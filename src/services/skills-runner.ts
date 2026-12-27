import { requirePresent } from "../lib/require-present";
import { invokeService } from "@/lib/service-client";
import { supabase } from "@/integrations/supabase/client";
import { extractCoinIds, extractRepo, type SkillId, skillLabel } from "@/lib/ai-skills";

/**
 * Runs the skills the router selected and turns each answer into a compact block
 * of context the model can reason over.
 *
 * Two rules learned from this codebase's own failures:
 *
 *   1. A skill that fails is reported as failed. Silence here would look exactly
 *      like "the model had nothing to say", which is the trap that kept the
 *      sign-in buttons broken for a day.
 *   2. Everything is bounded. A slow third-party API must not hold the chat
 *      hostage, so each call has its own deadline and the whole turn has a cap.
 */

export interface SkillRunResult {
  id: SkillId;
  label: string;
  ok: boolean;
  context?: (string) | undefined;
  error?: (string) | undefined;
}

const SKILL_TIMEOUT_MS = 9_000;

/**
 * Calls an Edge Function and never lets it hang the turn: the deadline rejects
 * and the skill is reported as failed. The provider's own message is preferred
 * over supabase-js's generic "non-2xx" so the chip can say *why* it failed.
 */
async function invoke<T>(name: string, body: unknown): Promise<T> {
  const pending = invokeService(name, { body });
  const deadline = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("tiempo de espera agotado")), SKILL_TIMEOUT_MS),
  );

  const settled = (await Promise.race([pending, deadline])) as {
    data: unknown;
    error: { message?: (string) | undefined; context?: (Response) | undefined } | null;
  };

  if (settled.error) throw new Error(await providerMessage(settled.error));
  return settled.data as T;
}

async function providerMessage(error: { message?: (string) | undefined; context?: (Response) | undefined }): Promise<string> {
  const response = error.context;
  if (response && typeof response.json === "function") {
    try {
      const body = (await response.json()) as { error?: (unknown) | undefined; message?: (unknown) | undefined };
      const detail = body?.error ?? body?.message;
      if (typeof detail === "string" && detail.trim()) return detail.trim();
    } catch {
      // Not JSON: fall through to the generic message.
    }
  }
  return error.message ?? "error desconocido";
}

/** Turns provider jargon into something a person can act on. */
function describeError(message: string): string {
  if (/unauthor|401/i.test(message)) return "requiere sesión iniciada";
  if (/forbidden origin/i.test(message)) return "origen no permitido por la función";
  if (/not configured|missing|no api key/i.test(message)) return "falta una clave en el backend";
  return message.slice(0, 140);
}

const stamp = () => new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC";

// --- Web search -------------------------------------------------------------

interface SearchHit {
  title?: (string) | undefined;
  url?: (string) | undefined;
  description?: (string) | undefined;
}

async function runWeb(query: string): Promise<string | null> {
  const data = await invoke<{ data?: (SearchHit[]) | undefined }>("firecrawl-search", {
    query: query.slice(0, 300),
    options: { limit: 4 },
  });
  const hits = (data?.data ?? []).filter((hit) => hit?.url || hit?.title);
  if (hits.length === 0) return null;

  return hits
    .map((hit, index) => {
      const title = hit.title?.trim() || "Sin título";
      const summary = hit.description?.replace(/\s+/g, " ").trim().slice(0, 240);
      return `[${index + 1}] ${title}\nURL: ${hit.url ?? "—"}${summary ? `\n${summary}` : ""}`;
    })
    .join("\n\n");
}

// --- Crypto market ----------------------------------------------------------

interface CoinQuote {
  usd?: (number) | undefined;
  usd_24h_change?: (number) | undefined;
}

async function runMarket(text: string): Promise<string | null> {
  const coinIds = extractCoinIds(text);
  if (coinIds.length === 0) return null;

  const data = await invoke<{ prices?: (Record<string, CoinQuote>) | undefined }>("crypto-price", {
    coinIds,
  });
  const prices = data?.prices;
  if (!prices) return null;

  const lines = Object.entries(prices)
    .filter(([, quote]) => typeof quote?.usd === "number")
    .map(([coin, quote]) => {
      const change = quote.usd_24h_change;
      const delta =
        typeof change === "number" ? ` (${change > 0 ? "+" : ""}${change.toFixed(2)} % en 24 h)` : "";
      return `- ${coin}: $${quote.usd!.toLocaleString("en-US")}${delta}`;
    });

  return lines.length ? lines.join("\n") : null;
}

// --- GitHub repository ------------------------------------------------------

interface RepoInfo {
  description?: (string) | undefined;
  language?: (string) | undefined;
  stargazers_count?: (number) | undefined;
  forks_count?: (number) | undefined;
  private?: (boolean) | undefined;
}

/**
 * Lectura de GitHub con dos caminos.
 *
 * El repositorio del proyecto es público, así que se lee por `/api/github`, la
 * función de Vercel: sin sesión, sin PAT y sin depender del proxy de Supabase.
 * Antes esta skill iba siempre por `github-proxy`, que exige JWT; a un invitado
 * le fallaba la consulta y el chip decía «requiere sesión iniciada» aunque el
 * repositorio que pedía leer fuera abierto. El proxy queda como respaldo para
 * cuando la ruta pública no esté disponible (por ejemplo en `vite dev`).
 */
async function githubRead<T>(params: {
  action: string;
  owner: string;
  repo: string;
  path?: (string) | undefined;
  branch?: (string) | undefined;
}): Promise<T> {
  try {
    const response = await fetch("/api/github", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(SKILL_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`/api/github respondió ${response.status}`);
    return (await response.json()) as T;
  } catch {
    // Sin función desplegada (dev) o caída: se intenta el proxy con sesión.
    return invoke<T>("github-proxy", params);
  }
}

interface RepoTree {
  tree?: Array<{ path?: string; type?: string }>;
}

interface RepoCommit {
  commit?: { message?: string };
}

async function runRepo(text: string): Promise<string | null> {
  const parsed = extractRepo(text);
  if (!parsed) return null;
  const { owner, repo } = parsed;

  // A repository the token cannot read fails the tree call but not the metadata,
  // so each call is settled independently instead of failing the whole skill.
  const settle = async <T,>(promise: Promise<T>): Promise<T | null> => {
    try {
      return await promise;
    } catch {
      return null;
    }
  };

  const info = await githubRead<RepoInfo>({ action: "repo_info", owner, repo });
  const [tree, commits] = await Promise.all([
    settle(githubRead<RepoTree>({ action: "tree", owner, repo, branch: "main" })),
    settle(githubRead<RepoCommit[]>({ action: "commits", owner, repo })),
  ]);

  if (!info && !tree && !commits) return null;

  const parts: string[] = [`### ${owner}/${repo}`];
  if (info) {
    parts.push(
      [
        info.description ? `Descripción: ${info.description}` : null,
        info.language ? `Lenguaje: ${info.language}` : null,
        typeof info.stargazers_count === "number" ? `Estrellas: ${info.stargazers_count}` : null,
        typeof info.forks_count === "number" ? `Forks: ${info.forks_count}` : null,
        typeof info.private === "boolean" ? `Visibilidad: ${info.private ? "privado" : "público"}` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    );
  }

  const files = (tree?.tree ?? [])
    .filter((entry) => entry.type === "blob" && entry.path)
    .slice(0, 40)
    .map((entry) => entry.path);
  if (files.length) parts.push(`Archivos (primeros ${files.length}):\n${files.join("\n")}`);

  const recent = (commits ?? [])
    .slice(0, 6)
    .map((entry) => entry.commit?.message?.split("\n")[0])
    .filter(Boolean);
  if (recent.length) parts.push(`Últimos commits:\n${recent.map((line) => `- ${line}`).join("\n")}`);

  return parts.length > 1 ? parts.join("\n\n") : null;
}

// --- Código del propio proyecto ---------------------------------------------

/** El repositorio de este terminal: público, así que se lee sin sesión. */
const PROJECT = { owner: "Alien69Flow", repo: "AiTor" } as const;

/**
 * Árbol real del proyecto para preguntas sobre su código.
 *
 * Devuelve recuento por carpeta de primer nivel y una muestra de rutas, no las
 * 500 y pico completas: el modelo necesita saber qué existe y cómo se organiza,
 * y el árbol entero se come el turno sin aportar más.
 */
async function runCode(): Promise<string | null> {
  const [tree, commits] = await Promise.all([
    githubRead<RepoTree>({ action: "tree", ...PROJECT, branch: "main" }).catch(() => null),
    githubRead<RepoCommit[]>({ action: "commits", ...PROJECT }).catch(() => null),
  ]);

  const blobs = (tree?.tree ?? []).filter(
    (entry): entry is { path: string; type: string } =>
      entry.type === "blob" && typeof entry.path === "string",
  );
  if (blobs.length === 0) return null;

  const byTop = new Map<string, number>();
  for (const entry of blobs) {
    const top = entry.path.includes("/") ? entry.path.split("/")[0] : "(raíz)";
    byTop.set(requirePresent(top), (byTop.get(requirePresent(top)) ?? 0) + 1);
  }
  const folders = [...byTop.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([folder, count]) => `- ${folder}/ · ${count} ficheros`);

  const sample = blobs
    .map((entry) => entry.path)
    .filter((path) => /^(src|api|supabase|scripts|docs)\//.test(path))
    .slice(0, 40);

  const parts = [
    `### ${PROJECT.owner}/${PROJECT.repo} · rama main`,
    `${blobs.length} ficheros en el árbol.`,
    `Carpetas de primer nivel:\n${folders.join("\n")}`,
  ];
  if (sample.length) parts.push(`Rutas de ejemplo:\n${sample.join("\n")}`);

  const recent = (commits ?? [])
    .slice(0, 5)
    .map((entry) => entry.commit?.message?.split("\n")[0])
    .filter((line): line is string => Boolean(line));
  if (recent.length) parts.push(`Últimos commits:\n${recent.map((line) => `- ${line}`).join("\n")}`);

  return parts.join("\n\n");
}

// --- OSINT ------------------------------------------------------------------

interface IntelEvent {
  title?: (string) | undefined;
  url?: (string) | undefined;
  source?: (string) | undefined;
  category?: (string) | undefined;
  severity?: (string) | undefined;
  summary?: (string) | undefined;
}

async function runOsint(): Promise<string | null> {
  const data = await invoke<{ events?: (IntelEvent[]) | undefined }>("osint-aggregator", { limit: 4 });
  const events = (data?.events ?? []).filter((event) => event?.title);
  if (events.length === 0) return null;

  return events
    .slice(0, 8)
    .map(
      (event, index) =>
        `[${index + 1}] (${event.severity ?? "—"} · ${event.category ?? "—"}) ${event.title}\n` +
        `${event.source ?? "fuente desconocida"} — ${event.url ?? ""}`,
    )
    .join("\n\n");
}

// --- Space weather ----------------------------------------------------------

interface SpaceWeather {
  kpIndex?: (number) | undefined;
  solarStorm?: (boolean) | undefined;
  stormLevel?: (string) | undefined;
  radioBlackout?: (string) | undefined;
  geomagneticStorm?: (string) | undefined;
}

async function runSpaceWeather(): Promise<string | null> {
  const data = await invoke<SpaceWeather>("noaa-space-weather", {});
  if (!data || typeof data.kpIndex !== "number") return null;

  const scale = (value?: (string) | undefined) => (!value || value === "none" ? "sin escala activa" : value);
  return [
    `Índice Kp actual: ${data.kpIndex}`,
    `Tormenta solar en curso: ${data.solarStorm ? "sí" : "no"}`,
    `Fulguraciones (R): ${scale(data.radioBlackout)}`,
    `Tormenta geomagnética (G): ${scale(data.geomagneticStorm)}`,
  ].join("\n");
}

// --- Orchestration ----------------------------------------------------------

async function execute(id: SkillId, text: string): Promise<string | null> {
  switch (id) {
    case "web":
      return runWeb(text);
    case "market":
      return runMarket(text);
    case "repo":
      return runRepo(text);
    case "code":
      return runCode();
    case "osint":
      return runOsint();
    case "spaceWeather":
      return runSpaceWeather();
  }
}

/**
 * Runs every selected skill in parallel. Never throws: a dead source becomes a
 * failed result, which the caller shows on the message instead of dropping.
 */
export async function runSkills(ids: SkillId[], text: string): Promise<SkillRunResult[]> {
  return Promise.all(
    ids.map(async (id) => {
      try {
        const context = await execute(id, text);
        return context
          ? { id, label: skillLabel(id), ok: true, context }
          : {
              id,
              label: skillLabel(id),
              ok: false,
              error: "la fuente no devolvió datos utilizables",
            };
      } catch (error) {
        return {
          id,
          label: skillLabel(id),
          ok: false,
          error: describeError(error instanceof Error ? error.message : "error desconocido"),
        };
      }
    }),
  );
}

/**
 * Turns the successful results into the block that rides along with the request.
 * Failed skills are listed by name so the model can say what it could not check
 * instead of inventing an answer.
 */
export function buildSkillContext(results: SkillRunResult[]): string[] {
  const blocks = results
    .filter((result) => result.ok && result.context)
    .map((result) => `### ${result.label} · ${stamp()}\n${result.context}`);

  const failed = results.filter((result) => !result.ok);
  if (failed.length) {
    blocks.push(
      `### Sin datos\nNo se pudo consultar: ${failed
        .map((result) => result.label)
        .join(", ")}. Dilo explícitamente en vez de suponer.`,
    );
  }

  return blocks;
}
