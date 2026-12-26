import {
  AUTH_SUPABASE_PUBLISHABLE_KEY,
  AUTH_SUPABASE_URL,
  authClient,
} from "@/integrations/supabase/client";
import { createAiTorMcpServer } from "@/lib/mcp";
import { DEFAULT_TIER } from "@/lib/mcp/gemini";
import type { McpDatabase, McpGitHub, McpServer } from "@/lib/mcp";
import type { McpToolDefinition, McpToolResult, McpTier } from "@/lib/mcp";

/**
 * Cliente MCP del navegador.
 *
 * Habla con las herramientas públicas y con las filas propias del usuario, y
 * para eso usa la **sesión** del proyecto de identidad: la consulta la autoriza
 * el RLS, no una comprobación en JavaScript. Nunca lleva la clave del modelo —
 * la conversación con Gemini va por el endpoint del servidor, que es el único
 * sitio donde `GEMINI_API_KEY` existe.
 */

/** Endpoint del agente. Se puede apuntar al backend Node en desarrollo. */
const AGENT_ENDPOINT = (import.meta.env["VITE_MCP_ENDPOINT"] as string) || "/api/mcp";

async function sessionToken(): Promise<string | null> {
  const { data } = await authClient.auth.getSession();
  return data.session?.access_token ?? null;
}

async function restSelect(
  table: string,
  columns: string,
  limit: number,
  filters: Record<string, string>,
): Promise<Record<string, unknown>[]> {
  const token = await sessionToken();
  if (!token) throw new Error("Necesitas iniciar sesión para leer tus datos");

  const url = new URL(`${AUTH_SUPABASE_URL}/rest/v1/${table}`);
  url.searchParams.set("select", columns);
  url.searchParams.set("limit", String(limit));
  for (const [column, value] of Object.entries(filters)) {
    url.searchParams.set(column, `eq.${value}`);
  }

  const response = await fetch(url, {
    headers: {
      apikey: AUTH_SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Supabase respondió ${response.status} en ${table}`);
  const rows = (await response.json()) as Record<string, unknown>[];
  return Array.isArray(rows) ? rows : [];
}

/** Puerto de base de datos: la sesión del usuario, sin privilegios extra. */
export const sessionDatabase: McpDatabase = { select: restSelect };

/**
 * Acciones de lectura: el repositorio es público, así que se leen sin sesión y
 * sin PAT desde `/api/github`.
 */
const GITHUB_READ_ACTIONS = [
  "repo_info",
  "tree",
  "contents",
  "get_file",
  "branches",
  "commits",
  "get_ref",
  "pull_requests",
  "check_runs",
] as const;

/**
 * Puerto de GitHub, con dos caminos a propósito:
 *
 *  - **lectura** → `/api/github`, la función de Vercel. El repositorio es
 *    público, así que no pide sesión ni token. Antes toda lectura pasaba por el
 *    proxy de Supabase y, sin sesión o sin el proxy desplegado, AI Tor no podía
 *    ni leer su propio árbol de ficheros.
 *  - **escritura** → `github-proxy`, que es el único sitio con token y
 *    allowlist, y exige rol `admin`. Ahí sí hace falta la sesión.
 */
async function githubCall(params: Record<string, unknown>): Promise<unknown> {
  const action = typeof params["action"] === "string" ? params["action"] : "";
  if ((GITHUB_READ_ACTIONS as readonly string[]).includes(action)) {
    return publicGithubCall(params);
  }

  const token = await sessionToken();
  if (!token) throw new Error("Necesitas iniciar sesión para proponer cambios en GitHub");

  const response = await fetch(`${AUTH_SUPABASE_URL}/functions/v1/github-proxy`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      apikey: AUTH_SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(25_000),
  });

  const payload = (await response.json().catch(() => null)) as
    | { error?: (string) | undefined; message?: (string) | undefined }
    | null;

  if (response.status === 404) {
    throw new Error(
      "GitHub: el proxy no está desplegado en el proyecto de identidad (github-proxy).",
    );
  }
  if (!response.ok) {
    throw new Error(`GitHub: ${payload?.error ?? payload?.message ?? `HTTP ${response.status}`}`);
  }
  if (payload && typeof payload === "object" && "error" in payload && payload.error) {
    throw new Error(`GitHub: ${payload.error}`);
  }
  return payload;
}

/** Lectura pública: sin `Authorization`, sin `apikey`, sin nada del usuario. */
async function publicGithubCall(params: Record<string, unknown>): Promise<unknown> {
  const response = await fetch("/api/github", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(25_000),
  });

  const payload = (await response.json().catch(() => null)) as
    | { error?: (string) | undefined; message?: (string) | undefined }
    | null;

  if (response.status === 404) {
    throw new Error(
      "GitHub: `/api/github` no está disponible en este despliegue (en local, usa el build de Vercel o el chat con sesión).",
    );
  }
  if (!response.ok) {
    throw new Error(`GitHub: ${payload?.error ?? payload?.message ?? `HTTP ${response.status}`}`);
  }
  return payload;
}

export const githubPort: McpGitHub = { call: githubCall };

/** Plan real del usuario. Sin fila legible (o sin tabla) se asume el gratuito. */
export async function getSessionTier(): Promise<McpTier> {
  const userId = (await authClient.auth.getUser()).data.user?.id;
  if (!userId) return DEFAULT_TIER;
  try {
    const rows = await restSelect("profiles", "tier", 1, { id: userId });
    const tier = rows[0]?.["tier"];
    return tier === "pro" || tier === "dao" ? tier : DEFAULT_TIER;
  } catch {
    return DEFAULT_TIER;
  }
}

/** Servidor MCP local listo para usar desde la interfaz. */
export function createSessionMcpServer(): McpServer {
  return createAiTorMcpServer({ db: sessionDatabase, github: githubPort });
}

/** Herramientas que este usuario puede ver, ya filtradas por plan. */
export async function listSessionTools(): Promise<McpToolDefinition[]> {
  return createSessionMcpServer().listTools(await getSessionTier());
}

/** Ejecuta una herramienta con el plan real del usuario. */
export async function callSessionTool(
  name: string,
  args: Record<string, unknown> = {},
): Promise<McpToolResult> {
  const tier = await getSessionTier();
  return createSessionMcpServer().callTool(name, args, {
    tier,
    db: sessionDatabase,
    github: githubPort,
    fetch,
  });
}

export interface AgentImage {
  /** Data URL ya lista para un `<img>`: el base64 no se reescribe en el chat. */
  url: string;
  alt: string;
}

/**
 * Audio generado en el turno (música o voz), también como data URL para que el
 * reproductor no dependa de ningún host externo ni de un enlace caducado.
 */
export interface AgentAudio {
  url: string;
  alt: string;
}

/**
 * Clip generado en el turno, como data URL igual que imagen y audio: el
 * reproductor no depende de ningún host externo ni de una URI de Veo que exige
 * la clave del servidor.
 */
export interface AgentVideo {
  url: string;
  alt: string;
}

export interface AgentAnswer {
  answer: string;
  /** Monólogo del modelo antes de responder; vacío si no lo publicó. */
  reasoning?: (string) | undefined;
  /** Imágenes que generaron las herramientas durante el turno. */
  images?: (AgentImage[]) | undefined;
  /** Música o voz generada durante el turno. */
  audios?: (AgentAudio[]) | undefined;
  /** Clips de vídeo generados durante el turno. */
  videos?: (AgentVideo[]) | undefined;
  toolCalls: Array<{ name: string; args: Record<string, unknown>; isError: boolean }>;
}

/**
 * Lo que el chat quiere saber mientras la respuesta se está escribiendo.
 *
 * `onDelta` recibe texto ya limpio (sin el razonamiento del modelo, que el
 * servidor descarta), así que el hook sólo tiene que añadirlo al mensaje.
 */
export interface AgentStreamHandlers {
  onDelta?: ((text: string) => void) | undefined;
  /**
   * Razonamiento del modelo, en su propio canal: llega antes que la respuesta
   * y nunca se mezcla con ella. El chat lo pinta plegado.
   */
  onThought?: ((text: string) => void) | undefined;
  /** Imagen recién generada por una herramienta, en cuanto está lista. */
  onImage?: ((image: AgentImage) => void) | undefined;
  /** Audio recién generado (música o voz). */
  onAudio?: ((audio: AgentAudio) => void) | undefined;
  /** Clip listo, por el mismo camino que la imagen. */
  onVideo?: ((video: AgentVideo) => void) | undefined;
  onTool?: ((name: string, isError: boolean) => void) | undefined;
}

interface AgentStreamEvent {
  type?: (string) | undefined;
  text?: (string) | undefined;
  name?: (string) | undefined;
  isError?: (boolean) | undefined;
  answer?: (string) | undefined;
  reasoning?: (string) | undefined;
  /** Evento `image`: base64 aparte para no tocar el texto de la respuesta. */
  mimeType?: (string) | undefined;
  data?: (string) | undefined;
  alt?: (string) | undefined;
  message?: (string) | undefined;
  toolCalls?: (AgentAnswer["toolCalls"]) | undefined;
}

/**
 * Pregunta al agente y va devolviendo el texto según llega.
 *
 * El endpoint responde `text/event-stream`; cada `data:` es un evento
 * `delta` (trozo de respuesta), `tool` / `tool-result` (herramienta ejecutada) o
 * `done` / `error`. Se lee con `getReader` porque `EventSource` no permite POST
 * ni mandar la cabecera de sesión.
 */
export async function streamAgentAnswer(
  prompt: string,
  handlers: AgentStreamHandlers = {},
): Promise<AgentAnswer> {
  const token = await sessionToken();
  if (!token) throw new Error("Necesitas iniciar sesión para usar el agente");

  const response = await fetch(AGENT_ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ prompt, stream: true }),
    signal: AbortSignal.timeout(90_000),
  });

  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    // 501 = clave del modelo sin configurar en el despliegue: no hay nada que
    // reintentar, el chat debe caer al oráculo sin herramientas.
    throw new Error(`El agente respondió ${response.status}: ${detail.slice(0, 200)}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const toolCalls: AgentAnswer["toolCalls"] = [];
  let answer = "";
  let reasoning = "";
  const images: AgentImage[] = [];
  const audios: AgentAudio[] = [];
  const videos: AgentVideo[] = [];
  let buffer = "";
  let failure: string | null = null;

  const handle = (raw: string) => {
    const payload = raw.trim();
    if (!payload || payload === "[DONE]") return;
    let event: AgentStreamEvent;
    try {
      event = JSON.parse(payload) as AgentStreamEvent;
    } catch {
      return;
    }

    if (event.type === "thought" && event.text) {
      reasoning += event.text;
      handlers.onThought?.(event.text);
    } else if (event.type === "image" && event.data) {
      const image = {
        url: `data:${event.mimeType || "image/png"};base64,${event.data}`,
        alt: event.alt || "Imagen generada",
      };
      images.push(image);
      handlers.onImage?.(image);
    } else if (event.type === "audio" && event.data) {
      const audio = {
        url: `data:${event.mimeType || "audio/mpeg"};base64,${event.data}`,
        alt: event.alt || "Audio generado",
      };
      audios.push(audio);
      handlers.onAudio?.(audio);
    } else if (event.type === "video" && event.data) {
      const video = {
        url: `data:${event.mimeType || "video/mp4"};base64,${event.data}`,
        alt: event.alt || "Vídeo generado",
      };
      videos.push(video);
      handlers.onVideo?.(video);
    } else if (event.type === "delta" && event.text) {
      answer += event.text;
      handlers.onDelta?.(event.text);
    } else if (event.type === "tool" && event.name) {
      toolCalls.push({ name: event.name, args: {}, isError: false });
    } else if (event.type === "tool-result" && event.name) {
      const call = toolCalls.find((entry) => entry.name === event.name);
      if (call) call.isError = event.isError === true;
      handlers.onTool?.(event.name, event.isError === true);
    } else if (event.type === "done") {
      if (event.answer) answer = event.answer;
      if (event.reasoning) reasoning = event.reasoning;
    } else if (event.type === "error") {
      failure = event.message || "El agente falló a mitad de la respuesta";
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let newline: number;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      if (line.startsWith("data:")) handle(line.slice(5));
    }
  }

  if (failure && !answer.trim()) throw new Error(failure);
  // El razonamiento no se reenvía aquí como delta: si el `done` trae la versión
  // final y el flujo ya la emitió por trozos, devolverla completa sirve para
  // guardarla en el mensaje sin duplicar lo que ya está en pantalla.
  return { answer: answer.trim(), reasoning: reasoning.trim(), images, audios, videos, toolCalls };
}

/** Pregunta al modelo a través del servidor: la clave nunca llega al navegador. */
export async function askAgent(prompt: string): Promise<AgentAnswer> {
  const token = await sessionToken();
  if (!token) throw new Error("Necesitas iniciar sesión para usar el agente");

  const response = await fetch(AGENT_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ prompt }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`El agente respondió ${response.status}: ${detail.slice(0, 200)}`);
  }
  return (await response.json()) as AgentAnswer;
}
