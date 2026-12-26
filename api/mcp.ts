/**
 * `POST /api/mcp` — servidor MCP de AI-TOR en Vercel.
 *
 * Acepta dos cuerpos:
 *
 *   { "jsonrpc": "2.0", "method": "tools/list" }  ó  { "method": "tools/call", "params": {…} }
 *   { "prompt": "¿dónde está la ISS ahora?" }     → agente con herramientas
 *
 * El cliente del chat llamaba a esta ruta desde el principio y no existía: solo
 * había montaje en el backend Node, que no está desplegado, así que en
 * producción el botón de herramientas MCP daba 404.
 *
 * **Este archivo no importa nada del proyecto a propósito.** La primera versión
 * montaba `src/lib/mcp/…` y el runtime de Vercel devolvió
 * `FUNCTION_INVOCATION_FAILED`, el mismo fallo que documenta
 * `api/predictions.ts`. El código de `src/lib/mcp` sigue siendo la referencia
 * para el navegador y para el backend Node; aquí va la copia ejecutable con las
 * mismas tres herramientas y los mismos topes.
 *
 * Reglas que no se negocian:
 *  - La identidad sale del `Bearer`, verificado contra el proyecto que firma la
 *    sesión. El plan se lee de `profiles.tier` con ese token; nunca del cuerpo.
 *  - `db.select` consulta con el token del llamante, así que el RLS decide qué
 *    filas ve el modelo.
 *  - `GEMINI_API_KEY` vive solo aquí; el navegador recibe texto, nunca la clave.
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import * as satellite from "satellite.js";

export const maxDuration = 60;

// Proyecto de identidad: firma la sesión y tiene `profiles`.
const AUTH_URL =
  process.env["AUTH_SUPABASE_URL"] ||
  process.env["VITE_AUTH_SUPABASE_URL"] ||
  "https://pnyigikagdxqaogbiift.supabase.co";

const AUTH_KEY =
  process.env["AUTH_SUPABASE_PUBLISHABLE_KEY"] ||
  process.env["VITE_AUTH_SUPABASE_PUBLISHABLE_KEY"] ||
  "sb_publishable_c4VVYw8uPzt7-24KvOre6A_91csa5Xp";

/**
 * La clave se lee en cada petición, no al importar el módulo: así un cambio en
 * Vercel (o una prueba que la inyecta) surte efecto sin redespliegue, y el
 * arranque en frío no se queda con un valor vacío de la primera carga.
 */
const rawGeminiKey = () =>
  process.env["GEMINI_API_KEY"] ||
  process.env["GOOGLE_API_KEY"] ||
  process.env["GOOGLE_GENERATIVE_AI_API_KEY"] ||
  "";

/**
 * Estado de la clave, no sólo «existe».
 *
 * Un `GEMINI_API_KEY=tu_clave_aqui` pegado en el panel de Vercel hacía que
 * `/api/mcp` dijera `geminiConfigured: true` y luego cada turno muriera con 400
 * del proveedor. Distinguir «falta» de «es un marcador» es la diferencia entre
 * buscar en el sitio correcto y dar vueltas.
 */
export type GeminiKeyState = "ok" | "placeholder" | "missing";

export function geminiKeyState(value: string | undefined): GeminiKeyState {
  const key = (value ?? "").trim();
  if (!key) return "missing";
  // Las claves de Google AI Studio son `AIza…` de ~39 caracteres. Se marca como
  // marcador cualquier cosa corta, con espacios o con las palabras que se usan
  // al documentar.
  if (key.length < 20 || /\s/.test(key)) return "placeholder";
  if (/^(xxx+|changeme|tu[_-]|your[_-]|pon[_-]|aqui|aquí|placeholder|<)/i.test(key)) {
    return "placeholder";
  }
  return "ok";
}

/** Clave utilizable, o cadena vacía: nunca una clave de mentira al proveedor. */
const geminiKey = () => (geminiKeyState(rawGeminiKey()) === "ok" ? rawGeminiKey().trim() : "");
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

/** Repositorio por defecto de las herramientas de GitHub. */
const DEFAULT_OWNER = "Alien69Flow";
const DEFAULT_REPO = "AiTor";

/**
 * Voces del modelo TTS. Vive arriba, con las constantes, porque el esquema de
 * `media.speech` la referencia al construirse el catálogo: declarada más abajo,
 * el módulo entero reventaba por acceso antes de inicializar.
 */
const TTS_VOICES = ["Kore", "Puck", "Charon", "Fenrir", "Aoede"];

type Tier = "free" | "pro" | "dao";
const TIER_RANK: Record<Tier, number> = { free: 0, pro: 1, dao: 2 };

interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  minTier: Tier;
  inputSchema: Record<string, unknown>;
}

interface ToolResult {
  content: { type: "text"; text: string }[];
  isError?: (boolean) | undefined;
  structuredContent?: (Record<string, unknown>) | undefined;
  /**
   * Imagen recién generada, para el cliente.
   *
   * Va fuera de `structuredContent` a propósito: si entrara ahí, el base64
   * volvería al modelo como `functionResponse` (megas de texto que no puede
   * leer) y engordaría cada ronda. `runAgentStream` la emite como evento
   * `image` y al modelo sólo le llega que ya se mostró.
   */
  image?: ({ mimeType: string; data: string; alt: string }) | undefined;
  /**
   * Audio generado (música o voz). Igual que la imagen: viaja al navegador por
   * su propio canal y el modelo sólo ve un `note` de que ya está en pantalla.
   */
  audio?: ({ mimeType: string; data: string; alt: string }) | undefined;
  /**
   * Clip ya generado, con el mismo trato que imagen y audio: el base64 nunca
   * entra en `structuredContent` (el modelo no puede leer megas de vídeo) y se
   * emite como evento `video` para que el chat lo reproduzca.
   */
  video?: ({ mimeType: string; data: string; alt: string }) | undefined;
}

/** Catálogo en orden. Se exporta para que las pruebas lo comprueben sin red. */
export const TOOLS: ToolDefinition[] = [
  {
    name: "telemetry.satellites",
    title: "Posiciones de satélites",
    description:
      "Posición actual (latitud, longitud, altitud) de los satélites del catálogo CelesTrak. " +
      'Con `match` se filtra por nombre, p. ej. "ISS" o "STARLINK".',
    minTier: "free",
    inputSchema: {
      type: "object",
      properties: {
        group: { type: "string", enum: ["stations", "active"], default: "stations" },
        match: { type: "string", description: "Filtro por nombre." },
        limit: { type: "integer", default: 10, minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: "osint.events",
    title: "Eventos OSINT",
    description:
      "Titulares geolocalizados de GDELT con fuente, enlace y tono (-100 a +100). " +
      "Es la misma señal que pinta el globo.",
    minTier: "free",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Consulta GDELT." },
        timespan: { type: "string", enum: ["1h", "6h", "24h", "7d"], default: "24h" },
        limit: { type: "integer", default: 15, minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: "weather.outlook",
    title: "Previsión y entorno",
    description:
      "Estado actual y próximas horas de un lugar: temperatura, humedad, viento, lluvia, índice de " +
      "secado de la ropa, nieve y cota, oleaje con bandera de baño y polen (Europa). Open-Meteo.",
    minTier: "free",
    inputSchema: {
      type: "object",
      properties: {
        place: { type: "string", description: "Nombre del lugar, p. ej. «Zaragoza»." },
        lat: { type: "number", description: "Latitud, si ya la conoces." },
        lon: { type: "number", description: "Longitud, si ya la conoces." },
      },
    },
  },
  {
    name: "weather.aemet",
    title: "Tiempo oficial en España (AEMET)",
    description:
      "Datos oficiales de AEMET OpenData: previsión diaria de un municipio por su código INE " +
      "(28079 = Madrid) o la observación de las últimas 24 h de una estación por su idema " +
      "(3195 = Retiro). Para el resto del mundo, `weather.outlook`. Necesita AEMET_API_KEY.",
    minTier: "free",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["municipio", "estacion"],
          default: "municipio",
          description: "`municipio` = previsión diaria; `estacion` = observación reciente.",
        },
        code: {
          type: "string",
          description:
            "Código INE de 5 dígitos para `municipio` (28079) o idema para `estacion` (3195).",
        },
      },
      required: ["code"],
    },
  },
  {
    name: "media.image",
    title: "Generar una imagen",
    description:
      "Crea una imagen a partir de una descripción con el modelo de imagen de Gemini y la muestra " +
      "en el chat. Cuesta créditos por imagen: úsala cuando pidan una imagen, no para ilustrar " +
      "cualquier respuesta. Para música está `media.music` y para voz, `media.speech`; vídeo no hay.",
    minTier: "pro",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "Descripción de la imagen. Si lleva texto, escribe ese texto entre comillas.",
        },
        aspect: {
          type: "string",
          enum: ["1:1", "16:9", "9:16", "4:3", "3:4"],
          default: "1:1",
          description: "Proporción del lienzo.",
        },
      },
      required: ["prompt"],
    },
  },
  {
    name: "media.music",
    title: "Componer música",
    description:
      "Genera una pieza musical a partir de una descripción con Lyria y la reproduce en el chat. " +
      "`duration: «clip»` produce 30 s (rápido, para probar la idea); `duration: «song»` produce " +
      "un tema completo con partes. Cuesta créditos: úsala cuando pidan música o una canción.",
    minTier: "pro",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description:
            "Qué música. Cuanto más concreto, mejor: instrumentos, tempo, tonalidad, ambiente y " +
            "estructura. Si quieres voz, pide la letra o dilo (en el idioma en que la quieras).",
        },
        duration: {
          type: "string",
          enum: ["clip", "song"],
          default: "clip",
          description: "`clip` = 30 s; `song` = tema completo.",
        },
      },
      required: ["prompt"],
    },
  },
  {
    name: "media.speech",
    title: "Poner voz a un texto",
    description:
      "Convierte un texto en voz con el modelo TTS de Gemini y la reproduce en el chat. " +
      "Sirve para locuciones y para leer en voz alta; no es clonación de voz.",
    minTier: "pro",
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Lo que debe decir, tal cual. Hasta 2.000 caracteres por llamada.",
        },
        voice: {
          type: "string",
          enum: TTS_VOICES,
          default: "Kore",
          description: "Timbre de la voz.",
        },
      },
      required: ["text"],
    },
  },
  {
    name: "media.video",
    title: "Generar un vídeo",
    description:
      "Genera un clip de 4, 6 u 8 segundos con Veo y lo muestra en el chat. Es una operación " +
      "larga: la primera llamada arranca el trabajo y devuelve un `operation`; una segunda " +
      "llamada con ese `operation` recoge el vídeo. Tarda entre uno y tres minutos, así que no " +
      "digas que el vídeo está listo hasta tenerlo. Cuesta créditos: úsala cuando pidan vídeo.",
    minTier: "pro",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "Qué pasa en el clip: escena, cámara, luz y estilo. Sin texto en pantalla.",
        },
        aspect: {
          type: "string",
          enum: ["16:9", "9:16"],
          default: "16:9",
          description: "Formato del clip.",
        },
        seconds: {
          type: "integer",
          enum: [4, 6, 8],
          default: 6,
          description: "Duración, en segundos.",
        },
        operation: {
          type: "string",
          description: "Operación ya arrancada (el `operation` que devolvió la llamada anterior).",
        },
      },
    },
  },
  {
    name: "github.repo",
    title: "Leer el repositorio",
    description:
      "Lee el repositorio de AI Tor en GitHub: árbol de ficheros, contenido de un fichero, " +
      "commits, pull requests abiertos o los checks de CI. Es la lectura con la que detecta " +
      "fallos y decide qué mejorar. Necesita sesión iniciada.",
    minTier: "free",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["repo_info", "tree", "contents", "get_file", "commits", "pull_requests", "check_runs"],
          description: "Qué se quiere leer. Por defecto, `tree`.",
          default: "tree",
        },
        path: { type: "string", description: "Ruta del fichero o carpeta." },
        branch: { type: "string", description: "Rama, etiqueta o commit. Por defecto `main`." },
        owner: { type: "string", description: `Propietario; por defecto ${DEFAULT_OWNER}.` },
        repo: { type: "string", description: `Repositorio; por defecto ${DEFAULT_REPO}.` },
      },
    },
  },
  {
    name: "github.propose",
    title: "Proponer un cambio",
    description:
      "Crea una rama, escribe un fichero y abre un pull request en borrador. Nunca escribe en " +
      "`main`: la mejora queda propuesta para revisión. Requiere plan pro y permiso de escritura " +
      "en el repositorio.",
    minTier: "pro",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Título del pull request y origen de la rama." },
        path: { type: "string", description: "Fichero a crear o modificar, relativo a la raíz." },
        content: { type: "string", description: "Contenido completo del fichero (texto)." },
        message: { type: "string", description: "Mensaje del commit; por defecto el título." },
        body: { type: "string", description: "Descripción del PR: qué cambia y por qué." },
        base: { type: "string", description: "Rama base; por defecto `main`." },
        owner: { type: "string", description: `Propietario; por defecto ${DEFAULT_OWNER}.` },
        repo: { type: "string", description: `Repositorio; por defecto ${DEFAULT_REPO}.` },
      },
      required: ["title", "path", "content"],
    },
  },
  {
    name: "db.select",
    title: "Leer mis datos",
    description:
      "Lee tu perfil y tus créditos. Sólo devuelve filas que tu sesión puede ver según RLS.",
    minTier: "pro",
    inputSchema: {
      type: "object",
      properties: {
        table: { type: "string", enum: ["profiles", "user_credits"] },
        columns: { type: "string" },
        filters: { type: "object" },
        limit: { type: "integer", default: 10, minimum: 1, maximum: 50 },
      },
      required: ["table"],
    },
  },
];

const READABLE_TABLES: Record<string, string[]> = {
  profiles: ["id", "display_name", "tier", "created_at", "updated_at"],
  user_credits: ["user_id", "paid_tier", "paid_until", "used", "updated_at"],
};

/**
 * Proxy de GitHub: vive en el proyecto de identidad porque es el único que
 * puede validar el JWT del llamante. Aquí sólo viaja la acción; el token de
 * servicio y la allowlist de repositorio se quedan allí.
 */
const GITHUB_PROXY = `${AUTH_URL}/functions/v1/github-proxy`;

const GDELT_DOC = "https://api.gdeltproject.org/api/v2/doc/doc";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const MARINE_URL = "https://marine-api.open-meteo.com/v1/marine";
const AIR_QUALITY_URL = "https://air-quality-api.open-meteo.com/v1/air-quality";
const GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search";
const WEATHER_HOURS = 6;
const TLE_URL = {
  stations: "https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle",
  active: "https://celestrak.org/NORAD/elements/gp.php?GROUP=active&FORMAT=tle",
} as const;

interface Caller {
  /** `null` en una llamada anónima: sólo alcanza las herramientas gratuitas. */
  userId: string | null;
  token: string | null;
  tier: Tier;
  /** Para el cubo de cuota cuando no hay usuario. */
  ip: string;
}

function json(body: unknown, status = 200) {
  return {
    status,
    headers: {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "authorization, content-type",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    },
    body: JSON.stringify(body),
  };
}

async function verifiedUserId(token: string): Promise<string | null> {
  try {
    const response = await fetch(`${AUTH_URL}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: AUTH_KEY },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return null;
    const user = (await response.json()) as { id?: (unknown) | undefined };
    return typeof user.id === "string" ? user.id : null;
  } catch {
    return null;
  }
}

/** Filas del propio usuario. El token del llamante es la única credencial. */
async function selectRows(
  token: string,
  table: string,
  columns: string,
  limit: number,
  filters: Record<string, string>,
): Promise<Record<string, unknown>[]> {
  const url = new URL(`${AUTH_URL}/rest/v1/${table}`);
  url.searchParams.set("select", columns);
  url.searchParams.set("limit", String(limit));
  for (const [column, value] of Object.entries(filters)) {
    url.searchParams.set(column, `eq.${value}`);
  }
  const response = await fetch(url, {
    headers: { apikey: AUTH_KEY, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Supabase respondió ${response.status} en ${table}`);
  const rows = (await response.json()) as Record<string, unknown>[];
  return Array.isArray(rows) ? rows : [];
}

/**
 * Identidad del llamante.
 *
 * Sin cabecera `Authorization` la llamada es **anónima**: plan gratuito y sólo
 * las herramientas públicas. Antes se respondía 401 a todo, así que una visita
 * sin cuenta no podía ni listar herramientas aunque el globo y sus datos sean
 * públicos. Una cabecera presente pero inválida sigue siendo 401: degradar una
 * sesión rota a invitado escondería el fallo.
 */
async function resolveCaller(authorization: string | undefined, ip: string): Promise<Caller | null> {
  if (!authorization) return { userId: null, token: null, tier: "free", ip };
  if (!authorization.startsWith("Bearer ")) return null;
  const token = authorization.slice("Bearer ".length).trim();
  if (!token) return null;
  const userId = await verifiedUserId(token);
  if (!userId) return null;

  let tier: Tier = "free";
  try {
    const rows = await selectRows(token, "profiles", "tier", 1, { id: userId });
    const value = rows[0]?.["tier"];
    if (value === "pro" || value === "dao") tier = value;
  } catch {
    // Sin tabla o sin permiso de lectura el plan es el gratuito: un fallo de
    // lectura nunca asciende a nadie.
  }
  return { userId, token, tier, ip };
}

/* -------------------------------- github -------------------------------- */

const GITHUB_API = "https://api.github.com";

/** Ruta codificada segmento a segmento: una ruta no puede cambiar la petición. */
function encodeRepoPath(path: unknown): string {
  if (typeof path !== "string" || !path) return "";
  return path
    .split("/")
    .filter((segment) => segment && segment !== ".")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/**
 * Lectura del repositorio **público**, sin token ni sesión.
 *
 * Mismo camino que `/api/github`, repetido aquí porque este montaje es
 * autocontenido (el runtime de Vercel ya falló resolviendo un import hermano,
 * ver `api/predictions.ts`). Si `GITHUB_TOKEN` existe en el entorno se usa para
 * ampliar la cuota; sin él, la lectura funciona igual contra el límite anónimo.
 */
async function githubRead(params: Record<string, unknown>): Promise<unknown> {
  const owner = typeof params["owner"] === "string" ? params["owner"] : DEFAULT_OWNER;
  const repo = typeof params["repo"] === "string" ? params["repo"] : DEFAULT_REPO;
  const action = typeof params["action"] === "string" ? params["action"] : "tree";
  if (!/^[\w.-]{1,100}$/.test(owner) || !/^[\w.-]{1,100}$/.test(repo)) {
    throw new Error("Repositorio inválido: owner y repo deben ser nombres de GitHub");
  }
  const path = encodeRepoPath(params["path"]);
  const branch = typeof params["branch"] === "string" ? params["branch"] : undefined;
  const ref = encodeURIComponent(
    typeof params["ref"] === "string" ? params["ref"] : branch || "main",
  );
  const base = `${GITHUB_API}/repos/${owner}/${repo}`;

  const urls: Record<string, string> = {
    repo_info: base,
    branches: `${base}/branches`,
    commits: `${base}/commits?per_page=10`,
    tree: `${base}/git/trees/${ref}?recursive=1`,
    get_ref: `${base}/git/ref/heads/${ref}`,
    check_runs: `${base}/commits/${ref}/check-runs`,
    pull_requests: `${base}/pulls?state=open&per_page=20`,
    contents: `${base}/contents${path ? `/${path}` : ""}${branch ? `?ref=${encodeURIComponent(branch)}` : ""}`,
    get_file: `${base}/contents${path ? `/${path}` : ""}${branch ? `?ref=${encodeURIComponent(branch)}` : ""}`,
  };

  const url = urls[action];
  if (!url) throw new Error(`Acción de lectura no permitida: ${action}`);

  const token = process.env["GITHUB_TOKEN"] || process.env["GITHUB_PAT"] || "";
  const response = await fetch(url, {
    headers: {
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "aitor-intel/1.0",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    signal: AbortSignal.timeout(20_000),
  });

  const payload = (await response.json().catch(() => null)) as
    | { message?: (string) | undefined }
    | unknown[]
    | null;

  if (response.ok) return payload;

  const detail =
    payload && !Array.isArray(payload) && typeof payload.message === "string"
      ? payload.message
      : `HTTP ${response.status}`;
  if (response.status === 429 || (response.status === 403 && /rate limit/i.test(detail))) {
    throw new Error(
      `GitHub alcanzó su límite de lecturas anónimas (60/hora por IP). ${token ? "" : "Configura GITHUB_TOKEN para ampliarlo."}`.trim(),
    );
  }
  throw new Error(`GitHub respondió ${response.status}: ${detail}`);
}

/**
 * Puerta de GitHub del agente: lectura pública directa, escritura por el proxy
 * (que es el único sitio con token, allowlist y comprobación de rol `admin`).
 */
async function githubCall(caller: Caller, params: Record<string, unknown>): Promise<unknown> {
  // Las herramientas `github.*` siguen pidiendo identidad en el agente: la
  // lectura pública es para `/api/github`, no para abrir el cubo de cuota del
  // invitado a un tercero.
  if (!caller.userId || !caller.token) {
    throw new Error("GitHub necesita una sesión iniciada en el agente");
  }
  const action = typeof params["action"] === "string" ? params["action"] : "";
  if (READ_ACTIONS.includes(action)) {
    return githubRead(params);
  }
  const response = await fetch(GITHUB_PROXY, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      apikey: AUTH_KEY,
      Authorization: `Bearer ${caller.token}`,
    },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(25_000),
  });

  const payload = (await response.json().catch(() => null)) as
    | { error?: (string) | undefined; message?: (string) | undefined }
    | null;

  if (response.status === 404) {
    throw new Error("GitHub: el proxy no está desplegado en el proyecto de identidad (github-proxy).");
  }
  if (!response.ok) {
    throw new Error(`GitHub: ${payload?.error ?? payload?.message ?? `HTTP ${response.status}`}`);
  }
  return payload;
}

/** Nombre de rama a partir del título: `aitor/…-AAAAMMDD`, sin acentos. */
function branchName(title: string, now = new Date()): string {
  const slug = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(
    now.getDate(),
  ).padStart(2, "0")}`;
  return `aitor/${slug || "mejora"}-${stamp}`;
}

function targetRepo(args: Record<string, unknown>) {
  const owner =
    typeof args["owner"] === "string" && args["owner"].trim() ? args["owner"].trim() : DEFAULT_OWNER;
  const name =
    typeof args["repo"] === "string" && args["repo"].trim() ? args["repo"].trim() : DEFAULT_REPO;
  return { owner, repo: name };
}

const READ_ACTIONS = [
  "repo_info",
  "tree",
  "contents",
  "get_file",
  "branches",
  "commits",
  "get_ref",
  "pull_requests",
  "check_runs",
];

async function runGitRepo(args: Record<string, unknown>, caller: Caller): Promise<ToolResult> {
  const action = typeof args["action"] === "string" ? args["action"] : "tree";
  if (!READ_ACTIONS.includes(action)) throw new Error(`Acción de lectura no permitida: ${action}`);
  const { owner, repo } = targetRepo(args);
  const data = await githubCall(caller, {
    action,
    owner,
    repo,
    path: typeof args["path"] === "string" ? args["path"] : undefined,
    branch: typeof args["branch"] === "string" ? args["branch"] : undefined,
    ref: typeof args["branch"] === "string" ? args["branch"] : undefined,
  });
  return ok({ owner, repo, action, data });
}

async function runGitPropose(args: Record<string, unknown>, caller: Caller): Promise<ToolResult> {
  const title = typeof args["title"] === "string" ? args["title"].trim() : "";
  const path = typeof args["path"] === "string" ? args["path"].trim().replace(/^\/+/, "") : "";
  const content = typeof args["content"] === "string" ? args["content"] : "";
  if (!title || !path) throw new Error("`title` y `path` son obligatorios");
  if (!content.trim()) throw new Error("`content` está vacío: no hay cambio que proponer");
  if (path.includes("..")) throw new Error("La ruta no puede salirse del repositorio");

  const { owner, repo } = targetRepo(args);
  const base = typeof args["base"] === "string" && args["base"].trim() ? args["base"].trim() : "main";
  const head = branchName(title);
  const message =
    typeof args["message"] === "string" && args["message"].trim() ? args["message"].trim() : title;
  const body = typeof args["body"] === "string" ? args["body"] : "";

  const baseRef = (await githubCall(caller, { action: "get_ref", owner, repo, branch: base })) as {
    object?: ({ sha?: string }) | undefined | undefined };
  };
  const baseSha = baseRef?.object?.sha;
  if (!baseSha) throw new Error(`No pude leer la rama ${base}`);

  await githubCall(caller, {
    action: "create_branch",
    owner,
    repo,
    new_branch: head,
    from_sha: baseSha,
  });

  // Si el fichero ya existe, la API exige su sha para reemplazarlo.
  let existingSha: string | undefined;
  try {
    const existing = (await githubCall(caller, {
      action: "get_file",
      owner,
      repo,
      path,
      branch: base,
    })) as { sha?: (string) | undefined };
    existingSha = existing?.sha;
  } catch {
    existingSha = undefined;
  }

  await githubCall(caller, {
    action: "create_or_update_file",
    owner,
    repo,
    path,
    branch: head,
    content: Buffer.from(content, "utf8").toString("base64"),
    message,
    sha: existingSha,
  });

  const pull = (await githubCall(caller, {
    action: "create_pull_request",
    owner,
    repo,
    head,
    base,
    title,
    body,
    draft: true,
  })) as { number?: (number) | undefined; html_url?: (string) | undefined };

  return ok({
    owner,
    repo,
    branch: head,
    path,
    pullRequest: pull?.number ?? null,
    url: pull?.html_url ?? null,
    draft: true,
  });
}

function asInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function ok(payload: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

function parseTleText(text: string): { name: string; line1: string; line2: string }[] {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const out: { name: string; line1: string; line2: string }[] = [];
  for (let i = 0; i + 2 < lines.length; i += 3) {
    if (!lines[i + 1].startsWith("1 ") || !lines[i + 2].startsWith("2 ")) continue;
    out.push({ name: lines[i], line1: lines[i + 1], line2: lines[i + 2] });
  }
  return out;
}

type ParsedTle = { name: string; line1: string; line2: string };

function positionOf(tle: ParsedTle, date: Date): { lat: number; lon: number; altKm: number } | null {
  try {
    const satrec = satellite.twoline2satrec(tle.line1, tle.line2);
    if (!satrec || (satrec as { error?: (number) | undefined }).error) return null;
    const pv = satellite.propagate(satrec, date);
    if (!pv || typeof pv.position === "boolean" || !pv.position) return null;
    const geo = satellite.eciToGeodetic(
      pv.position as satellite.EciVec3<number>,
      satellite.gstime(date),
    );
    const lat = satellite.degreesLat(geo.latitude);
    const lon = satellite.degreesLong(geo.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return { lat, lon, altKm: geo.height };
  } catch {
    return null;
  }
}

async function runSatellites(args: Record<string, unknown>): Promise<ToolResult> {
  const group = args["group"] === "active" ? "active" : "stations";
  const match = typeof args["match"] === "string" ? args["match"].trim().toUpperCase() : "";
  const limit = asInt(args["limit"], 10, 1, 50);

  const response = await fetch(TLE_URL[group], { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`CelesTrak respondió ${response.status}`);

  const catalogue = parseTleText(await response.text());
  if (catalogue.length === 0) throw new Error("CelesTrak devolvió un catálogo vacío");

  const now = new Date();
  const selected = (match ? catalogue.filter((tle) => tle.name.toUpperCase().includes(match)) : catalogue)
    .slice(0, limit);

  const satellites = selected
    .map((tle) => {
      const position = positionOf(tle, now);
      if (!position) return null;
      return {
        name: tle.name,
        lat: Number(position.lat.toFixed(4)),
        lon: Number(position.lon.toFixed(4)),
        altKm: Number(position.altKm.toFixed(1)),
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  return ok({
    source: "celestrak.org",
    group,
    at: now.toISOString(),
    catalogSize: catalogue.length,
    satellites,
  });
}

async function runOsint(args: Record<string, unknown>): Promise<ToolResult> {
  const query =
    typeof args["query"] === "string" && args["query"].trim()
      ? args["query"].trim()
      : "(conflict OR strike OR missile OR sanctions OR election OR market OR inflation OR crypto OR UAP OR satellite)";
  const timespan = ["1h", "6h", "24h", "7d"].includes(String(args["timespan"]))
    ? String(args["timespan"])
    : "24h";
  const limit = asInt(args["limit"], 15, 1, 50);

  const url =
    `${GDELT_DOC}?query=${encodeURIComponent(query)}` +
    `&mode=artlist&format=json&sort=hybridrel&timespan=${timespan}&maxrecords=${limit * 2}`;

  const response = await fetch(url, { signal: AbortSignal.timeout(14_000) });
  if (response.status === 429) {
    throw new Error("GDELT está limitando peticiones (429); reintenta en unos segundos");
  }
  if (!response.ok) throw new Error(`GDELT respondió ${response.status}`);

  const payload = (await response.json()) as {
    articles?: ({ title?: string; url?: string; domain?: string; seendate?: string; tone?: string | number }[]) | undefinedndate?: (string) | undefined; tone?: (string | number) | undefined }[];
  };

  const articles = (payload.articles ?? [])
    .filter((article) => (article.title ?? "").trim().length > 8)
    .slice(0, limit)
    .map((article) => {
      const stamp = article.seendate ?? "";
      const date =
        stamp.length >= 13
          ? new Date(
              `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T` +
                `${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:00Z`,
            )
          : new Date(0);
      const rawTone =
        typeof article.tone === "string" ? Number(article.tone.split(",")[0]) : Number(article.tone);
      return {
        title: (article.title ?? "").trim(),
        source: article.domain ?? "GDELT",
        url: article.url ?? "https://www.gdeltproject.org",
        timestamp: Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString(),
        tone: Number.isFinite(rawTone) ? rawTone : null,
      };
    });

  return ok({ source: "gdeltproject.org", timespan, count: articles.length, articles });
}

/* ------------------------------- entorno ------------------------------- */

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Mismos umbrales que `src/lib/environment-metrics.ts`, copiados aquí. */
function dryingIndexOf(
  temperatureC: number,
  humidityPercent: number,
  windKmh: number,
  precipitationMm: number,
): number {
  if (!Number.isFinite(temperatureC) || !Number.isFinite(humidityPercent)) return 0;
  if (precipitationMm > 0.1) return 0;
  const dryness = Math.min(100, Math.max(0, 100 - humidityPercent)) * 0.5;
  const wind = (Math.min(40, Math.max(0, Number.isFinite(windKmh) ? windKmh : 0)) / 40) * 25;
  const warmth = Math.min(1, Math.max(0, (temperatureC - 5) / 30)) * 25;
  return Math.round(Math.min(100, Math.max(0, dryness + wind + warmth)));
}

function dryingVerdictOf(index: number): string {
  if (index === 0) return "No se seca: está lloviendo.";
  if (index >= 70) return "Se seca sin problema.";
  if (index >= 40) return "Se seca despacio.";
  return "Casi no se seca.";
}

function seaFlagOf(waveHeightM: number): "verde" | "amarilla" | "roja" {
  if (!Number.isFinite(waveHeightM)) return "amarilla";
  if (waveHeightM >= 2) return "roja";
  if (waveHeightM >= 1) return "amarilla";
  return "verde";
}

const POLLEN_LABELS: [string, string][] = [
  ["grass_pollen", "gramíneas"],
  ["olive_pollen", "olivo"],
  ["birch_pollen", "abedul"],
  ["alder_pollen", "aliso"],
  ["ragweed_pollen", "ambrosía"],
];

function pollenLevelOf(grains: number): number {
  if (!Number.isFinite(grains) || grains < 1) return 0;
  if (grains < 10) return 1;
  if (grains < 50) return 2;
  return 3;
}

interface WeatherCurrent {
  time?: (string) | undefined;
  [key: string]: unknown;
}

interface WeatherResponse {
  current?: (WeatherCurrent) | undefined;
  hourly?: ({ time?: string[]; precipitation_probability?: (number | null)[]; precipitation?: (number | null)[] }) | undefinedtation?: ((number | null)[]) | undefined };
}

/** Una fuente opcional caída no puede tumbar la herramienta. */
async function optionalWeather(url: string): Promise<WeatherResponse | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (!response.ok) return null;
    return (await response.json()) as WeatherResponse;
  } catch {
    return null;
  }
}

async function runWeather(args: Record<string, unknown>): Promise<ToolResult> {
  let lat = asNumber(args["lat"]);
  let lon = asNumber(args["lon"]);
  let name = typeof args["place"] === "string" ? args["place"].trim() : "";

  if (lat === null || lon === null) {
    if (!name) throw new Error("Indica `place` (nombre) o `lat` + `lon`");
    const response = await fetch(
      `${GEOCODING_URL}?name=${encodeURIComponent(name)}&count=1&language=es&format=json`,
      { signal: AbortSignal.timeout(12_000) },
    );
    if (!response.ok) throw new Error(`El buscador de lugares respondió ${response.status}`);
    const payload = (await response.json()) as {
      results?: ({ name?: string; latitude?: number; longitude?: number; country_code?: string }[]) | undefineder) | undefined; country_code?: (string) | undefined }[];
    };
    const hit = payload.results?.[0];
    if (!hit || typeof hit.latitude !== "number" || typeof hit.longitude !== "number") {
      throw new Error(`No encuentro «${name}»; prueba con otro nombre o con coordenadas`);
    }
    lat = hit.latitude;
    lon = hit.longitude;
    name = hit.country_code ? `${hit.name ?? name} (${hit.country_code})` : (hit.name ?? name);
  }

  const currentFields =
    "temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation,snow_depth,freezing_level_height";
  const response = await fetch(
    `${FORECAST_URL}?latitude=${lat}&longitude=${lon}&current=${currentFields}` +
      `&hourly=precipitation_probability,precipitation&forecast_hours=${WEATHER_HOURS}&timezone=UTC`,
    { signal: AbortSignal.timeout(12_000) },
  );
  if (!response.ok) throw new Error(`Open-Meteo respondió ${response.status}`);
  const forecast = (await response.json()) as WeatherResponse;
  const now = forecast.current;
  if (!now) throw new Error("Open-Meteo no devolvió el estado actual");

  const temperatureC = asNumber(now["temperature_2m"]) ?? 0;
  const humidityPercent = asNumber(now["relative_humidity_2m"]) ?? 0;
  const windKmh = asNumber(now["wind_speed_10m"]) ?? 0;
  const precipitationMm = asNumber(now["precipitation"]) ?? 0;
  const index = dryingIndexOf(temperatureC, humidityPercent, windKmh, precipitationMm);

  const [marine, air] = await Promise.all([
    optionalWeather(
      `${MARINE_URL}?latitude=${lat}&longitude=${lon}` +
        `&current=wave_height,swell_wave_height,sea_surface_temperature&timezone=UTC`,
    ),
    optionalWeather(
      `${AIR_QUALITY_URL}?latitude=${lat}&longitude=${lon}` +
        `&current=grass_pollen,olive_pollen,birch_pollen,alder_pollen,ragweed_pollen&timezone=UTC`,
    ),
  ]);

  let pollen: { species: string; grains: number; level: number } | null = null;
  for (const [key, label] of POLLEN_LABELS) {
    const value = asNumber(air?.current?.[key]);
    if (value === null) continue;
    if (!pollen || value > pollen.grains) {
      pollen = { species: label, grains: value, level: pollenLevelOf(value) };
    }
  }

  const waveHeightM = asNumber(marine?.current?.["wave_height"]);
  const hourlyTime = forecast.hourly?.time ?? [];
  const probabilities = forecast.hourly?.precipitation_probability ?? [];
  const precipitations = forecast.hourly?.precipitation ?? [];
  const nextHours = hourlyTime.slice(0, WEATHER_HOURS).map((time, i) => ({
    time,
    precipitationProbability: asNumber(probabilities[i]),
    precipitationMm: asNumber(precipitations[i]),
  }));

  return ok({
    source: "open-meteo.com",
    place: { lat, lon, name: name || `${lat}, ${lon}` },
    observedAt: now.time ?? null,
    now: {
      temperatureC,
      humidityPercent,
      windKmh,
      precipitationMm,
      precipitationProbability: nextHours[0]?.precipitationProbability ?? null,
    },
    drying: { index, verdict: dryingVerdictOf(index) },
    snow: {
      snowDepthCm: Math.round((asNumber(now["snow_depth"]) ?? 0) * 100),
      freezingLevelM: asNumber(now["freezing_level_height"]),
    },
    sea:
      waveHeightM === null
        ? { available: false, note: "Open-Meteo Marine no cubre este punto (tierra adentro)." }
        : {
            available: true,
            waveHeightM,
            swellHeightM: asNumber(marine?.current?.["swell_wave_height"]),
            seaTemperatureC: asNumber(marine?.current?.["sea_surface_temperature"]),
            flag: seaFlagOf(waveHeightM),
            flagNote: "La bandera se deduce del oleaje; en playa manda la del socorrista.",
          },
    pollen: pollen
      ? { available: true, ...pollen, unit: "granos/m³" }
      : { available: false, note: "CAMS sólo publica recuentos de polen en Europa." },
    nextHours,
  });
}

/* -------------------------------- imágenes -------------------------------- */

/**
 * Modelos de imagen, del más nuevo al más antiguo.
 *
 * Se prueban en orden porque una cuenta concreta puede no tener acceso al
 * último: `imagen-4` está apagado desde 2026 y los IDs de imagen cambian a
 * menudo, así que una lista corta con reintento sobrevive mejor que un ID fijo.
 */
/* ------------------------------- audio ---------------------------------- */

/**
 * Música y voz con la misma clave de Gemini que las imágenes.
 *
 * Lyria responde por la API de interacciones (no por `generateContent`) y la
 * voz por el modelo TTS con `responseModalities: ["AUDIO"]`. Ambos devuelven
 * base64; la voz viene en PCM crudo (`audio/L16`), que ningún navegador
 * reproduce, así que aquí se le pone la cabecera WAV.
 */
const TTS_MODEL = "gemini-2.5-flash-preview-tts";
const MUSIC_CLIP_MODEL = "lyria-3-clip-preview";
const MUSIC_SONG_MODEL = "lyria-3.5";

/* --------------------- presupuesto de resultados --------------------- */

/**
 * Presupuesto de lo que vuelve al modelo desde una herramienta.
 *
 * Idea tomada de `headroom` (compresión de contexto para agentes): el bucle
 * hace hasta cuatro rondas y reenvía cada resultado completo, así que un árbol
 * de repositorio o una consulta larga llenan el contexto en la primera ronda.
 *
 * La regla que se copia es la importante: **no se recorta a ciegas**. Se
 * conserva el principio y el final —donde vive la conclusión— y del trozo
 * descartado se rescatan las líneas de error, porque perder un `FATAL` en medio
 * es peor que no comprimir.
 *
 * Vive aquí y no en `src/lib` a propósito: los imports relativos entre
 * funciones serverless rompen el despliegue de Vercel (ver `api/_venues.ts`).
 */
export const TOOL_RESULT_CHARS = 6_000;

const RESCUE_LINE =
  /\b(error|failed|failure|fatal|exception|denied|timeout|no se pudo|fall[oó]|inv[aá]lid[oa])\b/i;

/** Recorta un texto largo conservando principio, final y líneas de error. */
export function compressToolResult(text: string, maxChars = TOOL_RESULT_CHARS): string {
  if (text.length <= maxChars) return text;
  if (maxChars < 200) return text.slice(0, Math.max(0, maxChars));

  const headChars = Math.floor(maxChars * 0.55);
  const tailChars = Math.floor(maxChars * 0.35);
  const headRaw = text.slice(0, headChars);
  const tailRaw = text.slice(text.length - tailChars);
  const dropped = text.slice(headChars, text.length - tailChars);

  // Se corta por líneas completas cuando se puede: media línea confunde más.
  const headCut = headRaw.lastIndexOf("\n");
  const head = headCut > 0 ? headRaw.slice(0, headCut + 1) : headRaw;
  const tailCut = tailRaw.indexOf("\n");
  const tail = tailCut === -1 ? tailRaw : tailRaw.slice(tailCut + 1);

  const rescued = dropped
    .split("\n")
    .filter((line) => RESCUE_LINE.test(line))
    .slice(0, 8);

  const marker = `\n… [${dropped.length} caracteres omitidos de ${text.length}] …\n`;
  const conRescate = `${head}${marker}${rescued.length ? `${rescued.join("\n")}\n` : ""}${tail}`;
  // El rescate puede pasarse del presupuesto; si pasa, manda el presupuesto.
  return conRescate.length <= maxChars * 1.15 ? conRescate : `${head}${marker}${tail}`;
}

/**
 * Aplica el presupuesto respetando la forma: sólo se comprimen las cadenas.
 * Si aun así queda enorme (miles de claves cortas), se degrada a `{ text }`.
 */
export function budgetToolResponse(
  response: Record<string, unknown>,
  maxChars = TOOL_RESULT_CHARS,
): Record<string, unknown> {
  const walk = (value: unknown, depth: number): unknown => {
    if (typeof value === "string") return compressToolResult(value, maxChars);
    if (Array.isArray(value)) {
      return depth > 6
        ? compressToolResult(JSON.stringify(value), maxChars)
        : value.map((item) => walk(item, depth + 1));
    }
    if (value && typeof value === "object") {
      if (depth > 6) return value;
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        out[key] = walk(item, depth + 1);
      }
      return out;
    }
    return value;
  };

  const budgeted = walk(response, 0) as Record<string, unknown>;
  const serialized = JSON.stringify(budgeted);
  if (serialized.length <= maxChars * 3) return budgeted;
  return { text: compressToolResult(serialized, maxChars) };
}

/** Cabecera WAV (PCM lineal) de 44 bytes para un bloque de audio crudo. */
export function pcmToWav(
  pcm: Uint8Array,
  sampleRate = 24_000,
  channels = 1,
  bitsPerSample = 16,
): Uint8Array {
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) header[offset + i] = text.charCodeAt(i);
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + pcm.byteLength, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true); // tamaño del bloque fmt
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  write(36, "data");
  view.setUint32(40, pcm.byteLength, true);

  const wav = new Uint8Array(44 + pcm.byteLength);
  wav.set(header, 0);
  wav.set(pcm, 44);
  return wav;
}

/**
 * Saca el audio de una respuesta TTS.
 *
 * `mimeType` llega como `audio/L16;codec=pcm;rate=24000`: la frecuencia es
 * parte de la respuesta, no una constante, y equivocarla reproduce la voz a
 * otra velocidad.
 */
export function parseTtsAudio(payload: {
  candidates?: ({ content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] } }[]) | undefined undefined | undefined undefinedata?: (string) | undefined } }[] } }[];
}): { data: string; mimeType: string } | null {
  const part = (payload.candidates?.[0]?.content?.parts ?? []).find(
    (candidate) => candidate.inlineData?.data,
  );
  if (!part?.inlineData?.data) return null;

  const mime = part.inlineData.mimeType ?? "audio/L16;rate=24000";
  if (!/L16|pcm|wav/i.test(mime)) return { data: part.inlineData.data, mimeType: mime };

  const rate = Number(/(?:rate|samplerate)=?(\d{4,6})/i.exec(mime)?.[1] ?? 24_000);
  const pcm = Uint8Array.from(Buffer.from(part.inlineData.data, "base64"));
  const wav = pcmToWav(pcm, Number.isFinite(rate) && rate > 0 ? rate : 24_000);
  return { data: Buffer.from(wav).toString("base64"), mimeType: "audio/wav" };
}

/**
 * Saca la pista de una interacción de Lyria.
 *
 * La respuesta es una secuencia de pasos: los `model_output` llevan bloques de
 * contenido, y el de `type: "audio"` es la canción. Los bloques de texto son
 * la letra o la estructura, que se devuelven aparte.
 */
export function parseMusicAudio(payload: {
  steps?: ({ type?: string; content?: { type?: string; data?: string; text?: string; mimeType?: string }[] }[]) | undefined string }[]) | undefinedstring) | undefined; mimeType?: (string) | undefined }[] }[];
}): { data: string; mimeType: string; lyrics: string } | null {
  let audio: { data: string; mimeType: string } | null = null;
  const text: string[] = [];
  for (const step of payload.steps ?? []) {
    if (step.type !== "model_output") continue;
    for (const block of step.content ?? []) {
      if (block.type === "audio" && block.data) {
        audio = { data: block.data, mimeType: block.mimeType || "audio/mpeg" };
      } else if (block.type === "text" && block.text) {
        text.push(block.text);
      }
    }
  }
  return audio ? { ...audio, lyrics: text.join("\n").trim() } : null;
}

const IMAGE_MODELS = ["gemini-3.1-flash-image", "gemini-3-pro-image", "gemini-2.5-flash-image"];
const IMAGE_ASPECTS = ["1:1", "16:9", "9:16", "4:3", "3:4"];

interface GeneratedImage {
  model: string;
  mimeType: string;
  data: string;
}

/**
 * Pide una imagen al modelo de imagen de Gemini.
 *
 * `responseModalities: ["IMAGE"]` es lo que convierte el endpoint de chat en
 * generador: sin eso devuelve texto describiendo la imagen que no ha creado.
 * Si un modelo contesta 404 (no disponible para esta clave) se prueba el
 * siguiente; un 429 corta, porque es la cuota compartida y reintentar sólo
 * gasta más.
 */
async function generateImage(prompt: string, aspect: string): Promise<GeneratedImage> {
  let lastError = "Ningún modelo de imagen disponible para esta clave";

  for (const model of IMAGE_MODELS) {
    const response = await fetch(`${GEMINI_BASE}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": geminiKey() },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: aspect } },
      }),
      signal: AbortSignal.timeout(45_000),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      lastError = `${model} respondió ${response.status}: ${detail.slice(0, 160)}`;
      if (response.status === 429) break;
      continue;
    }

    const payload = (await response.json()) as {
      candidates?: ({ content?: { parts?: GeminiPart[] } }[]) | undefined undefined | undefined } }[];
    };
    const part = (payload.candidates?.[0]?.content?.parts ?? []).find(
      (candidate) => candidate.inlineData?.data,
    );
    if (part?.inlineData?.data) {
      return {
        model,
        mimeType: part.inlineData.mimeType || "image/png",
        data: part.inlineData.data,
      };
    }
    // 200 sin imagen = filtro de seguridad o respuesta sólo de texto.
    lastError = `${model} no devolvió imagen (puede haber bloqueado el contenido)`.trim();
  }

  throw new Error(lastError);
}

/**
 * Música con Lyria. La API de interacciones devuelve una secuencia de pasos, y
 * el tema va en base64 dentro del bloque de audio: no hay URL que descargar.
 */
async function generateMusic(
  prompt: string,
  duration: "clip" | "song",
): Promise<{ model: string; mimeType: string; data: string; lyrics: string }> {
  const model = duration === "song" ? MUSIC_SONG_MODEL : MUSIC_CLIP_MODEL;
  const response = await fetch(`${GEMINI_BASE}/interactions`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": geminiKey() },
    body: JSON.stringify({ model, input: prompt }),
    // Un tema completo tarda más que un clip; el tope de la función manda.
    signal: AbortSignal.timeout(duration === "song" ? 55_000 : 45_000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Lyria respondió ${response.status}: ${detail.slice(0, 200)}`);
  }

  const parsed = parseMusicAudio((await response.json()) as Parameters<typeof parseMusicAudio>[0]);
  if (!parsed) throw new Error("Lyria no devolvió audio (puede haber bloqueado el contenido)");
  return { model, ...parsed };
}

/** Voz con el modelo TTS: devuelve PCM crudo, así que se envuelve en WAV. */
async function generateSpeech(
  text: string,
  voice: string,
): Promise<{ model: string; mimeType: string; data: string }> {
  const response = await fetch(`${GEMINI_BASE}/models/${TTS_MODEL}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": geminiKey() },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
      },
    }),
    signal: AbortSignal.timeout(50_000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`TTS respondió ${response.status}: ${detail.slice(0, 200)}`);
  }

  const parsed = parseTtsAudio((await response.json()) as Parameters<typeof parseTtsAudio>[0]);
  if (!parsed) throw new Error("El modelo de voz no devolvió audio");
  return { model: TTS_MODEL, ...parsed };
}

async function runMusic(args: Record<string, unknown>): Promise<ToolResult> {
  const prompt = typeof args["prompt"] === "string" ? args["prompt"].trim().slice(0, 1_000) : "";
  if (prompt.length < 3) throw new Error("`prompt` es obligatorio para componer música");
  const duration = args["duration"] === "song" ? "song" : "clip";

  const track = await generateMusic(prompt, duration);
  const note = track.lyrics
    ? "La pieza ya se está reproduciendo en el chat; su letra va en `lyrics`. No la describas como enlace."
    : "La pieza ya se está reproduciendo en el chat. No la describas como enlace.";
  return {
    content: [{ type: "text", text: JSON.stringify({ ok: true, model: track.model, mimeType: track.mimeType }) }],
    structuredContent: {
      ok: true,
      model: track.model,
      mimeType: track.mimeType,
      ...(track.lyrics && { lyrics: track.lyrics.slice(0, 2_000) }),
      note,
    },
    audio: { mimeType: track.mimeType, data: track.data, alt: prompt },
  };
}

async function runSpeech(args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args["text"] === "string" ? args["text"].trim().slice(0, 2_000) : "";
  if (text.length < 2) throw new Error("`text` es obligatorio para generar la voz");
  const voice = TTS_VOICES.includes(String(args["voice"])) ? String(args["voice"]) : "Kore";

  const speech = await generateSpeech(text, voice);
  return {
    content: [{ type: "text", text: JSON.stringify({ ok: true, model: speech.model, mimeType: speech.mimeType }) }],
    structuredContent: {
      ok: true,
      model: speech.model,
      voice,
      note: "La locución ya se está reproduciendo en el chat. No la describas como enlace.",
    },
    audio: { mimeType: speech.mimeType, data: speech.data, alt: text.slice(0, 120) },
  };
}

async function runImage(args: Record<string, unknown>): Promise<ToolResult> {
  const prompt = typeof args["prompt"] === "string" ? args["prompt"].trim().slice(0, 1_200) : "";
  if (prompt.length < 3) throw new Error("`prompt` es obligatorio para generar una imagen");
  const aspect = IMAGE_ASPECTS.includes(String(args["aspect"])) ? String(args["aspect"]) : "1:1";

  const generated = await generateImage(prompt, aspect);
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({ ok: true, model: generated.model, mimeType: generated.mimeType }),
      },
    ],
    structuredContent: {
      ok: true,
      model: generated.model,
      mimeType: generated.mimeType,
      note: "La imagen ya se ha mostrado al usuario en el chat. No la describas como enlace ni repitas el prompt entero.",
    },
    image: { mimeType: generated.mimeType, data: generated.data, alt: prompt },
  };
}

/* -------------------------------- AEMET --------------------------------- */

/**
 * AEMET OpenData, con su rareza de dos pasos.
 *
 * La API no devuelve los datos: devuelve un sobre (`estado`, `descripcion`,
 * `datos`) donde `datos` es la URL del JSON de verdad. Ese segundo salto es el
 * que rompe a quien la llama por primera vez, así que se resuelve aquí y el
 * modelo sólo ve el resumen. La clave viaja en `api_key`, y AEMET limita fuerte:
 * un 429 no se reintenta, se explica.
 *
 * Las capas de avisos (CAP) quedan fuera a propósito: llegan como tar.gz de XML
 * y descomprimir un tar dentro de la función no compensa para responder una
 * pregunta de tiempo.
 */
const AEMET_BASE = "https://opendata.aemet.es/opendata/api";

/** Presencia de la clave. No se adivina su formato: sólo si hay algo. */
export function aemetKeyState(value: string | undefined): "ok" | "missing" {
  return value && value.trim().length > 0 ? "ok" : "missing";
}

const rawAemetKey = () => process.env["AEMET_API_KEY"] || "";

export type AemetEnvelope =
  | { state: "ok"; dataUrl: string }
  | { state: "error"; status: number; message: string };

/** Lee el sobre de AEMET: 200 con URL de datos, o el error tal cual lo cuenta. */
export function parseAemetEnvelope(payload: {
  estado?: (number | string) | undefined;
  descripcion?: (string) | undefined;
  datos?: (string) | undefined;
}): AemetEnvelope {
  const status = Number(payload?.estado ?? 0);
  if (status === 200 && typeof payload.datos === "string" && /^https?:\/\//.test(payload.datos)) {
    return { state: "ok", dataUrl: payload.datos };
  }
  return {
    state: "error",
    status: Number.isFinite(status) ? status : 0,
    message: (payload?.descripcion || "AEMET no devolvió la URL de datos").slice(0, 180),
  };
}

const aemetNumber = (value: unknown): number | null => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export interface AemetDay {
  fecha: string;
  maxima: number | null;
  minima: number | null;
  lluvia: number | null;
}

/**
 * Resumen de la previsión municipal.
 *
 * El JSON completo son cientos de nodos por día (viento por franjas, estado del
 * cielo por horas). Al modelo le sirve el día, la máxima, la mínima y la
 * probabilidad de lluvia; lo demás se quedaría en el presupuesto de contexto.
 */
export function summarizeAemetForecast(payload: unknown): {
  municipio: string;
  provincia: string;
  dias: AemetDay[];
} {
  const first = Array.isArray(payload) ? (payload[0] as Record<string, unknown> | undefined) : undefined;
  const prediccion = first?.["prediccion"] as { dia?: (unknown[]) | undefined } | undefined;
  const dias: AemetDay[] = (prediccion?.dia ?? []).slice(0, 4).map((raw) => {
    const day = (raw ?? {}) as Record<string, unknown>;
    const temperatura = (day["temperatura"] ?? {}) as Record<string, unknown>;
    const prob = Array.isArray(day["probPrecipitacion"])
      ? (day["probPrecipitacion"][0] as { value?: (unknown) | undefined } | undefined)?.value
      : undefined;
    return {
      fecha: typeof day["fecha"] === "string" ? day["fecha"].slice(0, 10) : "",
      maxima: aemetNumber(temperatura["maxima"]),
      minima: aemetNumber(temperatura["minima"]),
      lluvia: aemetNumber(prob),
    };
  });
  return {
    municipio: typeof first?.["municipio"] === "string" ? first["municipio"] : "",
    provincia: typeof first?.["provincia"] === "string" ? first["provincia"] : "",
    dias,
  };
}

/** Última observación de una estación, con la hora a la que se midió. */
export function summarizeAemetObservation(payload: unknown): {
  idema: string;
  ubi: string;
  muestras: number;
  ultima: {
    hora: string;
    temperatura: number | null;
    humedad: number | null;
    viento: number | null;
    presion: number | null;
  } | null;
} {
  const rows = Array.isArray(payload) ? (payload as Record<string, unknown>[]) : [];
  const last = rows[rows.length - 1];
  return {
    idema: typeof last?.["idema"] === "string" ? last["idema"] : "",
    ubi: typeof last?.["ubi"] === "string" ? last["ubi"] : "",
    muestras: rows.length,
    ultima: last
      ? {
          hora: typeof last["fint"] === "string" ? last["fint"] : "",
          temperatura: aemetNumber(last["ta"]),
          humedad: aemetNumber(last["hr"]),
          viento: aemetNumber(last["vv"]),
          presion: aemetNumber(last["pres"]),
        }
      : null,
  };
}

/** Pide un recurso de AEMET y devuelve el JSON de la segunda URL. */
async function fetchAemet(resource: string): Promise<unknown> {
  const key = rawAemetKey().trim();
  if (!key) {
    throw new Error(
      "Falta AEMET_API_KEY en el despliegue. Se pide gratis en opendata.aemet.es y va en las variables de Vercel.",
    );
  }

  const url = new URL(`${AEMET_BASE}${resource}`);
  url.searchParams.set("api_key", key);
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(25_000),
  });

  if (response.status === 401 || response.status === 403) {
    throw new Error("AEMET rechazó la clave (401/403): revisa AEMET_API_KEY");
  }
  if (response.status === 429) {
    throw new Error("AEMET está limitando las peticiones (429): espera un minuto antes de reintentar");
  }
  if (!response.ok) throw new Error(`AEMET respondió ${response.status}`);

  const envelope = parseAemetEnvelope(
    (await response.json()) as { estado?: (number) | undefined; descripcion?: (string) | undefined; datos?: (string) | undefined },
  );
  if (envelope.state === "error") {
    throw new Error(`AEMET: ${envelope.message}${envelope.status ? ` (estado ${envelope.status})` : ""}`);
  }

  const data = await fetch(envelope.dataUrl, { signal: AbortSignal.timeout(25_000) });
  if (!data.ok) throw new Error(`Los datos de AEMET respondieron ${data.status}`);
  return await data.json();
}

async function runAemet(args: Record<string, unknown>): Promise<ToolResult> {
  const action = args["action"] === "estacion" ? "estacion" : "municipio";
  const code = String(args["code"] ?? "").trim();
  if (!/^\d{4,5}$/.test(code)) {
    throw new Error(
      "`code` debe ser numérico: INE de 5 dígitos (28079) para previsión o idema (3195) para estación",
    );
  }

  if (action === "municipio") {
    const summary = summarizeAemetForecast(
      await fetchAemet(`/prediccion/especifica/municipio/diaria/${code}`),
    );
    if (summary.dias.length === 0) {
      throw new Error("AEMET no devolvió días de previsión para ese municipio");
    }
    return ok({
      source: "AEMET",
      action,
      ...summary,
      note: "Previsión oficial diaria de AEMET. Cita la fuente y la fecha del dato.",
    });
  }

  const summary = summarizeAemetObservation(
    await fetchAemet(`/observacion/convencional/datos/estacion/${code}`),
  );
  if (!summary.ultima) {
    throw new Error("AEMET no devolvió observaciones para esa estación");
  }
  return ok({
    source: "AEMET",
    action,
    ...summary,
    note: "Observación oficial de las últimas 24 h. Cita AEMET y la hora de la medida.",
  });
}

/* -------------------------------- vídeo --------------------------------- */

/**
 * Veo, por operaciones largas.
 *
 * El clip tarda entre uno y tres minutos y la función se corta a los sesenta
 * segundos, así que no se puede esperar aquí dentro. La herramienta trabaja en
 * dos pasos: arranca la operación y devuelve su nombre; una segunda llamada con
 * `operation` la recoge. Mientras corre se dice tal cual, en vez de prometer un
 * vídeo que todavía no existe.
 *
 * Los modelos van de rápido a bueno: un 404 (no disponible para esta clave) pasa
 * al siguiente, y un 429 corta porque es la cuota compartida.
 */
const VIDEO_MODELS = ["veo-3.1-fast-generate-preview", "veo-3.0-fast-generate-001"];
const VIDEO_ASPECTS = ["16:9", "9:16"];
const VIDEO_SECONDS = [4, 6, 8];

/**
 * Techo de un clip que puede viajar en la respuesta, en caracteres base64.
 *
 * Limitar la respuesta ronda los 4,5 MB y el base64 pesa un tercio más que el
 * mp4, así que por encima de esto el vídeo existe pero no se puede incrustar.
 * En ese caso se dice cuánto ocupa y se ofrece un clip más corto: nunca se
 * corta el base64 a la mitad, que sería un vídeo roto.
 */
export const MAX_INLINE_VIDEO_BASE64 = 3_000_000;

export type VideoOperationState =
  | { state: "running" }
  | { state: "failed"; error: string }
  | { state: "empty" }
  | { state: "ready"; uri: string; mimeType: string };

/**
 * Estado de una operación de Veo.
 *
 * `done` sin muestras no es un fallo de transporte: casi siempre es el filtro de
 * contenido. Se distingue de `running` para no dejar al modelo reintentando una
 * operación que ya terminó vacía.
 */
export function parseVideoOperation(payload: {
  done?: (boolean) | undefined;
  error?: ({ message?: string }) | undefined | undefined };
  response?: ({
    generateVideoResponse?: { generatedSamples?: { video?: { uri?: string; mimeType?: string } }[] };
  }) | undefinedundefined | undefined undefinedype?: (string) | undefined } }[] };
  };
}): VideoOperationState {
  if (payload.error?.message) return { state: "failed", error: payload.error.message.slice(0, 200) };
  if (!payload.done) return { state: "running" };
  const sample = payload.response?.generateVideoResponse?.generatedSamples?.find(
    (entry) => entry.video?.uri,
  );
  if (!sample?.video?.uri) return { state: "empty" };
  return { state: "ready", uri: sample.video.uri, mimeType: sample.video.mimeType || "video/mp4" };
}

/** ¿Cabe el clip en la respuesta? Un base64 vacío no es un vídeo. */
export function fitsInlineVideo(base64: string, limit = MAX_INLINE_VIDEO_BASE64): boolean {
  return base64.length > 0 && base64.length <= limit;
}

/** Arranca una generación y devuelve el nombre de la operación. */
async function startVideo(
  prompt: string,
  aspect: string,
  seconds: number,
): Promise<{ model: string; operation: string }> {
  let lastError = "Ningún modelo de vídeo disponible para esta clave";

  for (const model of VIDEO_MODELS) {
    const response = await fetch(`${GEMINI_BASE}/models/${model}:predictLongRunning`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": geminiKey() },
      body: JSON.stringify({
        instances: [{ prompt }],
        parameters: { aspectRatio: aspect, durationSeconds: seconds, resolution: "720p" },
      }),
      signal: AbortSignal.timeout(45_000),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      lastError = `${model} respondió ${response.status}: ${detail.slice(0, 160)}`;
      if (response.status === 429) break;
      continue;
    }

    const payload = (await response.json()) as { name?: (string) | undefined };
    if (payload.name) return { model, operation: payload.name };
    lastError = `${model} no devolvió el nombre de la operación`;
  }

  throw new Error(lastError);
}

/** Consulta una operación arrancada antes. */
async function readVideoOperation(operation: string): Promise<VideoOperationState> {
  const path = operation.replace(/^\/+/, "");
  const response = await fetch(`${GEMINI_BASE}/${path}`, {
    headers: { "x-goog-api-key": geminiKey() },
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`La operación de vídeo respondió ${response.status}: ${detail.slice(0, 160)}`);
  }

  return parseVideoOperation((await response.json()) as Parameters<typeof parseVideoOperation>[0]);
}

/** Descarga el mp4 con la clave del servidor: la URI de Veo no es pública. */
async function downloadVideo(
  uri: string,
  mimeType: string,
): Promise<{ mimeType: string; data: string }> {
  const url = new URL(uri);
  url.searchParams.set("alt", "media");
  const response = await fetch(url, {
    headers: { "x-goog-api-key": geminiKey() },
    signal: AbortSignal.timeout(55_000),
  });

  if (!response.ok) throw new Error(`La descarga del vídeo respondió ${response.status}`);

  const bytes = new Uint8Array(await response.arrayBuffer());
  return {
    mimeType: response.headers.get("content-type") || mimeType,
    data: Buffer.from(bytes).toString("base64"),
  };
}

const VIDEO_WAIT_NOTE =
  "El clip se está generando (Veo tarda entre uno y tres minutos y esta llamada no puede " +
  "esperar). Vuelve a llamar a `media.video` con el `operation` que acabas de recibir para " +
  "recogerlo. No digas que el vídeo está listo.";

async function runVideo(args: Record<string, unknown>): Promise<ToolResult> {
  const operation = typeof args["operation"] === "string" ? args["operation"].trim() : "";
  if (operation) return await collectVideo(operation);

  const prompt = typeof args["prompt"] === "string" ? args["prompt"].trim().slice(0, 1_200) : "";
  if (prompt.length < 3) throw new Error("`prompt` es obligatorio para generar un vídeo");
  const aspect = VIDEO_ASPECTS.includes(String(args["aspect"])) ? String(args["aspect"]) : "16:9";
  const seconds = VIDEO_SECONDS.includes(Number(args["seconds"])) ? Number(args["seconds"]) : 6;

  const started = await startVideo(prompt, aspect, seconds);
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          ok: true,
          model: started.model,
          operation: started.operation,
          state: "running",
        }),
      },
    ],
    structuredContent: {
      ok: true,
      model: started.model,
      operation: started.operation,
      aspect,
      seconds,
      state: "running",
      note: VIDEO_WAIT_NOTE,
    },
  };
}

async function collectVideo(operation: string): Promise<ToolResult> {
  const state = await readVideoOperation(operation);
  if (state.state === "failed") throw new Error(`Veo falló: ${state.error}`);
  if (state.state === "empty") {
    throw new Error("La operación terminó sin vídeo (puede haber bloqueado el contenido)");
  }
  if (state.state === "running") {
    return {
      content: [{ type: "text", text: JSON.stringify({ ok: true, operation, state: "running" }) }],
      structuredContent: {
        ok: true,
        operation,
        state: "running",
        note: "Todavía se está generando. Vuelve a llamar en un minuto.",
      },
    };
  }

  const file = await downloadVideo(state.uri, state.mimeType);
  if (!fitsInlineVideo(file.data)) {
    const mb = Math.round((file.data.length * 0.75) / 1_048_576 * 10) / 10;
    return {
      content: [{ type: "text", text: JSON.stringify({ ok: true, state: "ready", tooLarge: true }) }],
      structuredContent: {
        ok: true,
        state: "ready",
        tooLarge: true,
        megabytes: mb,
        note:
          `El vídeo existe y ocupa ${mb} MB, más de lo que cabe en el chat. Dilo tal cual y ` +
          "ofrece un clip de 4 segundos, en vez de inventar un enlace o fingir que se ha mostrado.",
      },
    };
  }

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({ ok: true, state: "ready", mimeType: file.mimeType }),
      },
    ],
    structuredContent: {
      ok: true,
      state: "ready",
      mimeType: file.mimeType,
      note: "El vídeo ya se está reproduciendo en el chat. No lo describas como enlace.",
    },
    video: { mimeType: file.mimeType, data: file.data, alt: "Clip generado con Veo" },
  };
}

async function runDbSelect(args: Record<string, unknown>, caller: Caller): Promise<ToolResult> {
  const table = String(args["table"] ?? "");
  const allowed = READABLE_TABLES[table];
  if (!allowed) throw new Error(`Tabla no permitida: ${table}`);

  const requestedColumns =
    typeof args["columns"] === "string" && args["columns"].trim()
      ? args["columns"].split(",").map((column) => column.trim()).filter(Boolean)
      : [...allowed];
  const unknown = requestedColumns.filter((column) => !allowed.includes(column));
  if (unknown.length > 0) {
    throw new Error(`Columnas no permitidas en ${table}: ${unknown.join(", ")}`);
  }

  const filters: Record<string, string> = {};
  const raw = args["filters"];
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!allowed.includes(key)) throw new Error(`No se puede filtrar ${table} por ${key}`);
      if (value === null || value === undefined) continue;
      filters[key] = String(value);
    }
  }

  if (!caller.token) throw new Error("Necesitas iniciar sesión para leer tus datos");

  const limit = asInt(args["limit"], 10, 1, 50);
  const rows = await selectRows(caller.token, table, requestedColumns.join(","), limit, filters);
  return ok({ table, columns: requestedColumns, count: rows.length, rows });
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
  caller: Caller,
): Promise<ToolResult> {
  const tool = TOOLS.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`Herramienta desconocida: ${name}`);
  if (TIER_RANK[caller.tier] < TIER_RANK[tool.minTier]) {
    throw new Error(`La herramienta ${name} requiere plan ${tool.minTier}`);
  }

  try {
    if (name === "telemetry.satellites") return await runSatellites(args);
    if (name === "osint.events") return await runOsint(args);
    if (name === "weather.outlook") return await runWeather(args);
    if (name === "media.image") return await runImage(args);
    if (name === "media.music") return await runMusic(args);
    if (name === "media.speech") return await runSpeech(args);
    if (name === "media.video") return await runVideo(args);
    if (name === "weather.aemet") return await runAemet(args);
    if (name === "github.repo") return await runGitRepo(args, caller);
    if (name === "github.propose") return await runGitPropose(args, caller);
    return await runDbSelect(args, caller);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Error de la herramienta";
    // Igual que el registro local: el fallo se devuelve como contenido para que
    // el modelo lo explique, no como excepción de protocolo.
    return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
  }
}

/* ------------------------------ protocolo ------------------------------ */

function handleJsonRpc(
  body: { id?: (string | number | null) | undefined; method?: (string) | undefined; params?: (Record<string, unknown>) | undefined },
  caller: Caller,
) {
  const id = body.id ?? null;
  // Las herramientas de GitHub hablan por un proxy que valida la identidad: a
  // un invitado no se le ofrecen, porque listarlas sería prometer algo que no
  // puede ejecutar.
  const visible = TOOLS.filter(
    (tool) =>
      TIER_RANK[tool.minTier] <= TIER_RANK[caller.tier] &&
      (caller.userId !== null || !tool.name.startsWith("github.")),
  );

  switch (body.method) {
    case "initialize":
      return json({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "aitor-mcp", version: "1.0.0" },
          capabilities: { tools: {} },
        },
      });
    case "ping":
      return json({ jsonrpc: "2.0", id, result: {} });
    case "tools/list":
      return json({ jsonrpc: "2.0", id, result: { tools: visible } });
    case "tools/call": {
      const name = String(body.params?.["name"] ?? "");
      const args = (body.params?.["arguments"] ?? {}) as Record<string, unknown>;
      // `.catch` no es decorativo: el rechazo por plan insuficiente sale de
      // `callTool` antes de su propio try, y sin capturarlo la promesa quedaba
      // sin manejar y el handler terminaba en un 500 sin JSON-RPC de vuelta.
      return callTool(name, args, caller)
        .then((result) => json({ jsonrpc: "2.0", id, result }))
        .catch((error: unknown) =>
          json({
            jsonrpc: "2.0",
            id,
            error: {
              code: -32603,
              message: error instanceof Error ? error.message : "Error de la herramienta",
            },
          }),
        );
    }
    default:
      return Promise.resolve(
        json({ jsonrpc: "2.0", id, error: { code: -32601, message: `Método no soportado: ${body.method}` } }),
      );
  }
}

/* -------------------------------- gemini -------------------------------- */

const NOT_A_CHAT_MODEL = /embedding|imagen|image|tts|veo|robotics|vision|learnlm/i;

function pickModel(names: string[]): string | null {
  const usable = names
    .map((name) => name.replace(/^models\//, ""))
    .filter((name) => !NOT_A_CHAT_MODEL.test(name));
  if (usable.length === 0) return null;
  const score = (name: string) => {
    let value = 0;
    if (/flash/i.test(name)) value += 4;
    if (/lite/i.test(name)) value += 1;
    if (/preview|exp/i.test(name)) value -= 2;
    const version = /gemini-(\d+)(?:\.(\d+))?/i.exec(name);
    if (version) value += Number(version[1]) * 2 + Number(version[2] ?? 0) / 10;
    return value;
  };
  return usable.sort((a, b) => score(b) - score(a))[0] ?? null;
}

const schemaTypes: Record<string, string> = {
  string: "STRING",
  number: "NUMBER",
  integer: "INTEGER",
  boolean: "BOOLEAN",
  array: "ARRAY",
  object: "OBJECT",
};

function toGeminiSchema(property: Record<string, unknown>): Record<string, unknown> {
  const schema: Record<string, unknown> = { type: schemaTypes[String(property["type"])] ?? "STRING" };
  if (property["description"]) schema["description"] = property["description"];
  if (property["enum"]) schema["enum"] = property["enum"];
  return schema;
}

function geminiTools(tools: ToolDefinition[]) {
  return [
    {
      functionDeclarations: tools.map((tool) => {
        const properties = (tool.inputSchema["properties"] ?? {}) as Record<string, Record<string, unknown>>;
        const parameters: Record<string, unknown> = {
          type: "OBJECT",
          properties: Object.fromEntries(
            Object.entries(properties).map(([key, value]) => [key, toGeminiSchema(value)]),
          ),
        };
        if (Array.isArray(tool.inputSchema["required"]) && tool.inputSchema["required"].length) {
          parameters["required"] = tool.inputSchema["required"];
        }
        return { name: tool.name, description: tool.description, parameters };
      }),
    },
  ];
}

/** Un modelo Flash utilizable; se descubre para no fijar uno que caduque. */
async function resolveModel(): Promise<string> {
  const response = await fetch(`${GEMINI_BASE}/models`, {
    headers: { "x-goog-api-key": geminiKey() },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Gemini /models respondió ${response.status}`);
  const payload = (await response.json()) as {
    models?: ({ name: string; supportedGenerationMethods?: string[] }[]) | undefined undefined }[];
  };
  const names = (payload.models ?? [])
    .filter((model) => (model.supportedGenerationMethods ?? []).includes("generateContent"))
    .map((model) => model.name);
  const chosen = pickModel(names);
  if (!chosen) throw new Error("La cuenta no expone ningún modelo de chat");
  return chosen;
}

interface GeminiPart {
  text?: (string) | undefined;
  /** Marca de razonamiento: va al panel plegable, nunca a la respuesta. */
  thought?: (boolean) | undefined;
  functionCall?: ({ name?: string; args?: Record<string, unknown> }) | undefineding, unknown>) | undefined };
  functionResponse?: ({ name: string; response: Record<string, unknown> }) | undefined;
  /** Bytes de una imagen generada (base64) o adjunta. */
  inlineData?: ({ mimeType?: string; data?: string }) | undefinedata?: (string) | undefined };
}

async function generate(model: string, body: Record<string, unknown>) {
  const response = await fetch(`${GEMINI_BASE}/models/${model}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": geminiKey() },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Gemini ${response.status}: ${detail.slice(0, 200)}`);
  }
  const payload = (await response.json()) as {
    candidates?: ({ content?: { role?: string; parts?: GeminiPart[] } }[]) | undefined undefined(GeminiPart[]) | undefined } }[];
  };
  const content = payload.candidates?.[0]?.content;
  if (!content?.parts?.length) throw new Error("Gemini devolvió una respuesta sin partes");
  // Igual que en el flujo: el razonamiento del modelo no es la respuesta.
  return content.parts.filter((part) => !part.thought);
}

/**
 * Rondas del bucle de herramientas.
 *
 * Con tres, una pregunta de código se quedaba a medias: el modelo pedía el
 * árbol, luego el fichero, y ya no le quedaba turno para redactar con lo leído.
 * Cuatro cubre ese camino (árbol → fichero → otra lectura → respuesta) sin
 * abrir la puerta a bucles infinitos.
 */
const MAX_ROUNDS = 4;

/**
 * Gemini en modo flujo. `streamGenerateContent?alt=sse` emite un sobre SSE por
 * trozo; de cada uno salen las partes con texto (incluido el razonamiento) y
 * las llamadas a función. Quien consume decide qué es respuesta y qué es
 * pensamiento: aquí ya no se tira nada, porque el chat lo enseña plegado.
 *
 * Las partes `thought: true` **nunca** se suman a la respuesta ni se devuelven
 * al modelo en la ronda siguiente: son su monólogo interno, y reinyectarlas
 * hacía que el turno siguiente las tomara por texto propio.
 */
async function* streamGenerate(model: string, body: Record<string, unknown>): AsyncGenerator<GeminiPart> {
  const response = await fetch(`${GEMINI_BASE}/models/${model}:streamGenerateContent?alt=sse`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": geminiKey() },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(55_000),
  });
  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Gemini ${response.status}: ${detail.slice(0, 200)}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let newline: number;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;

      let payload: {
        candidates?: ({ content?: { parts?: (GeminiPart & { thought?: boolean })[] } }[]) | undefined undefined | undefinedundefined })[] } }[];
      };
      try {
        payload = JSON.parse(data);
      } catch {
        continue;
      }

      for (const part of payload.candidates?.[0]?.content?.parts ?? []) {
        if (part.text || part.functionCall?.name) yield part;
      }
    }
  }
}

/**
 * Mismo bucle de herramientas que `runAgent`, pero cada trozo de texto se
 * empuja al cliente en cuanto llega.
 */
async function runAgentStream(
  prompt: string,
  caller: Caller,
  emit: (event: Record<string, unknown>) => void,
) {
  const model = await resolveModel();
  const visible = TOOLS.filter((tool) => TIER_RANK[tool.minTier] <= TIER_RANK[caller.tier]);
  const contents: { role: string; parts: GeminiPart[] }[] = [{ role: "user", parts: [{ text: prompt }] }];
  const toolCalls: { name: string; args: Record<string, unknown>; isError: boolean }[] = [];
  let answer = "";
  let reasoning = "";

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const body: Record<string, unknown> = {
      contents,
      tools: geminiTools(visible),
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      ...thinkingConfig(model),
    };

    const roundParts: GeminiPart[] = [];
    for await (const part of streamGenerate(model, body)) {
      if (part.thought) {
        // El razonamiento va por su propio canal: se emite como `thought` y no
        // se guarda en `roundParts`, así que no vuelve a entrar en `contents`.
        if (part.text) {
          reasoning += part.text;
          emit({ type: "thought", text: part.text });
        }
        continue;
      }
      roundParts.push(part);
      if (part.text) {
        answer += part.text;
        emit({ type: "delta", text: part.text });
      }
    }

    const calls = roundParts.filter((part) => part.functionCall?.name);
    if (calls.length === 0) {
      emit({ type: "done", answer: answer.trim(), reasoning: reasoning.trim(), toolCalls, model });
      return { answer: answer.trim(), reasoning: reasoning.trim(), toolCalls, model };
    }

    contents.push({ role: "model", parts: roundParts });
    const responses: GeminiPart[] = [];

    for (const part of calls) {
      const name = part.functionCall?.name as string;
      const args = part.functionCall?.args ?? {};
      emit({ type: "tool", name });
      const result = await callTool(name, args, caller);
      const isError = result.isError === true;
      toolCalls.push({ name, args, isError });
      emit({ type: "tool-result", name, isError });
      // La imagen va al navegador por su propio canal: el modelo nunca ve el
      // base64, sólo el `note` de que ya está en pantalla.
      if (result.image) {
        emit({
          type: "image",
          mimeType: result.image.mimeType,
          data: result.image.data,
          alt: result.image.alt,
        });
      }
      // El clip viaja por su propio evento: un mp4 no se mete en el contexto.
      if (result.video) {
        emit({
          type: "video",
          mimeType: result.video.mimeType,
          data: result.video.data,
          alt: result.video.alt,
        });
      }
      // El audio viaja igual: el modelo no ve el base64, sólo sabe que suena.
      if (result.audio) {
        emit({
          type: "audio",
          mimeType: result.audio.mimeType,
          data: result.audio.data,
          alt: result.audio.alt,
        });
      }
      responses.push({
        functionResponse: {
          name,
          // El resultado vuelve al modelo con presupuesto: un árbol de
          // repositorio entero llena el contexto en una ronda.
          response: budgetToolResponse(
            result.structuredContent ?? { text: result.content[0]?.text ?? "" },
          ),
        },
      });
    }

    contents.push({ role: "user", parts: responses });
  }

  const fallback = "Se agotaron las rondas de herramientas sin respuesta final.";
  emit({ type: "done", answer: answer.trim() || fallback, reasoning: reasoning.trim(), toolCalls, model });
  return { answer: answer.trim() || fallback, reasoning: reasoning.trim(), toolCalls, model };
}

/**
 * Pide el razonamiento visible, pero sólo a los modelos que lo tienen.
 *
 * `thinkingConfig` no existe en los modelos anteriores a 2.5: mandarlo a un
 * 1.5 devuelve 400 y tumbaría el turno entero. Sin este `generationConfig` el
 * modelo piensa igual, pero no publica el monólogo y el panel se queda vacío.
 */
function thinkingConfig(model: string): Record<string, unknown> {
  if (!/gemini-(2\.5|3|4)|thinking/i.test(model)) return {};
  return { generationConfig: { thinkingConfig: { includeThoughts: true } } };
}

/**
 * Instrucciones del operador.
 *
 * Tres reglas que vienen de fallos reales del chat:
 *
 *  - «Usa la herramienta» explícito, porque sin él el modelo contestaba de
 *    memoria preguntas sobre su propio código.
 *  - «No narres tu razonamiento»: el monólogo previo se mostraba como respuesta.
 *  - «No inventes códigos de error»: al no tener herramientas, el modelo se
 *    sacaba de la manga `INTERFACE_NOT_BOUND`, que parece un error del sistema y
 *    manda al usuario a buscar un fallo que no existe.
 */
const SYSTEM_PROMPT =
  "Eres AI Tor, el operador de este terminal. Responde en el idioma del usuario, " +
  "directo y sin narrar tu razonamiento ni enumerar los pasos que vas a dar. " +
  "Cuando la respuesta dependa de datos reales —el árbol o el contenido del " +
  "repositorio, telemetría orbital, base de datos, previsión meteorológica, " +
  "eventos OSINT— usa la herramienta en vez de contestar de memoria. Para el " +
  "tiempo oficial de España (`weather.aemet`) usa el código INE del municipio o el " +
  "idema de la estación; para cualquier otro país, `weather.outlook`. El " +
  "repositorio del proyecto es Alien69Flow/AiTor: para hablar de su código usa " +
  "github.repo con action `tree`, `contents` o `get_file`. Cita siempre la fuente " +
  "y la hora del dato. Si una herramienta falla, di cuál es y qué error dio, con " +
  "palabras normales; jamás inventes códigos de interfaz ni mensajes como " +
  "INTERFACE_NOT_BOUND. Si no tienes herramienta para lo que te piden, dilo y " +
  "ofrece lo que sí puedes consultar. Para imágenes («dibuja», «genera una " +
  "imagen de…») usa `media.image`; para música o canciones, `media.music`; para " +
  "locuciones o leer algo en voz alta, `media.speech`. Las cuatro cuestan créditos: " +
  "úsalas cuando las piden, no para ilustrar. Para vídeo usa `media.video` (Veo): arranca " +
  "la operación, recógela con `operation` y sólo entonces di que el clip está listo. Si " +
  "la operación sigue corriendo o el clip no cabe en la respuesta, dilo tal cual.";

async function runAgent(prompt: string, caller: Caller) {
  const model = await resolveModel();
  const visible = TOOLS.filter((tool) => TIER_RANK[tool.minTier] <= TIER_RANK[caller.tier]);
  const contents: { role: string; parts: GeminiPart[] }[] = [{ role: "user", parts: [{ text: prompt }] }];
  const toolCalls: { name: string; args: Record<string, unknown>; isError: boolean }[] = [];

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const body: Record<string, unknown> = {
      contents,
      tools: geminiTools(visible),
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    };

    const parts = await generate(model, body);
    const calls = parts.filter((part) => part.functionCall?.name);

    if (calls.length === 0) {
      return {
        answer: parts.map((part) => part.text ?? "").join("").trim(),
        reasoning: "",
        toolCalls,
        model,
      };
    }

    contents.push({ role: "model", parts });
    const responses: GeminiPart[] = [];

    for (const part of calls) {
      const name = part.functionCall?.name as string;
      const args = part.functionCall?.args ?? {};
      const result = await callTool(name, args, caller);
      toolCalls.push({ name, args, isError: result.isError === true });
      responses.push({
        functionResponse: {
          name,
          response: budgetToolResponse(
            result.structuredContent ?? { text: result.content[0]?.text ?? "" },
          ),
        },
      });
    }

    contents.push({ role: "user", parts: responses });
  }

  return {
    answer: "Se agotaron las rondas de herramientas sin respuesta final.",
    reasoning: "",
    toolCalls,
    model,
  };
}

/* ------------------------- cuota por usuario ------------------------- */

const BUCKETS = new Map<string, number[]>();

function withinQuota(userId: string): boolean {
  const now = Date.now();
  const hits = (BUCKETS.get(userId) ?? []).filter((at) => now - at < 60_000);
  if (hits.length >= 10) {
    BUCKETS.set(userId, hits);
    return false;
  }
  hits.push(now);
  BUCKETS.set(userId, hits);
  if (BUCKETS.size > 5_000) BUCKETS.clear();
  return true;
}

/* ------------------------------- handler ------------------------------- */

export default async function mcp(req: VercelRequest, res: VercelResponse) {
  const send = (result: { status: number; headers: Record<string, string>; body: string }) => {
    res.status(result.status);
    for (const [key, value] of Object.entries(result.headers)) res.setHeader(key, value);
    res.send(result.body);
  };

  if (req.method === "OPTIONS") {
    res.status(204);
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "authorization, content-type");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    return res.end();
  }
  // Sonda de salud, sin sesión y sin secretos: dice si el bucle de herramientas
  // puede funcionar en este despliegue. Sin esto, un `GEMINI_API_KEY` ausente
  // sólo se notaba como un chat que contestaba sin herramientas.
  if (req.method === "GET") {
    return send(
      json({
        ok: true,
        service: "mcp",
        geminiConfigured: Boolean(geminiKey()),
        geminiKeyState: geminiKeyState(rawGeminiKey()),
        // Clave aparte, con su propia fila en Conexiones: AEMET es opcional.
        aemetKeyState: aemetKeyState(rawAemetKey()),
        envVarSeen: process.env["GEMINI_API_KEY"]
          ? "GEMINI_API_KEY"
          : process.env["GOOGLE_API_KEY"]
            ? "GOOGLE_API_KEY"
            : process.env["GOOGLE_GENERATIVE_AI_API_KEY"]
              ? "GOOGLE_GENERATIVE_AI_API_KEY"
              : null,
        tools: TOOLS.length,
        toolNames: TOOLS.map((tool) => tool.name),
        maxRounds: MAX_ROUNDS,
        // Presupuesto con el que un resultado vuelve al modelo (ver
        // `compressToolResult`): el operador puede verlo sin leerse el código.
        toolResultChars: TOOL_RESULT_CHARS,
        hint: geminiKey()
          ? "El agente puede ejecutar herramientas; pide sesión iniciada en el chat."
          : geminiKeyState(rawGeminiKey()) === "placeholder"
            ? "La variable existe pero no parece una clave real (marcador de posición): el chat responderá sin herramientas."
            : "Falta GEMINI_API_KEY en las variables del despliegue: el chat responderá sin herramientas.",
      }),
    );
  }
  if (req.method !== "POST") return send(json({ error: "Usa POST" }, 405));

  const forwarded = req.headers["x-forwarded-for"];
  const ip = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0].trim() ||
    req.socket?.remoteAddress ||
    "unknown";

  const caller = await resolveCaller(req.headers.authorization, ip);
  if (!caller) return send(json({ error: "No autorizado" }, 401));

  const body = (typeof req.body === "string" ? safeParse(req.body) : req.body) as
    | {
        id?: (string | number | null) | undefined;
        method?: (string) | undefined;
        params?: (Record<string, unknown>) | undefined;
        prompt?: (unknown) | undefined;
        stream?: (unknown) | undefined;
      }
    | null;

  if (!body || typeof body !== "object") return send(json({ error: "El cuerpo debe ser JSON" }, 400));

  if (typeof body.prompt === "string" && body.prompt.trim()) {
    // El bucle del modelo gasta la cuota de una clave compartida, así que no se
    // abre a invitados: sin identidad no hay a quién cobrarle el turno.
    if (!caller.userId) {
      return send(json({ error: "Inicia sesión para usar el agente MCP" }, 401));
    }
    if (!geminiKey()) {
      const state = geminiKeyState(rawGeminiKey());
      return send(
        json(
          {
            error:
              state === "placeholder"
                ? "GEMINI_API_KEY existe pero es un marcador de posición, no una clave real"
                : "GEMINI_API_KEY no está configurada en el despliegue",
            geminiKeyState: state,
          },
          501,
        ),
      );
    }
    if (!withinQuota(caller.userId)) {
      return send(json({ error: "Demasiadas peticiones por minuto; reintenta en unos segundos" }, 429));
    }
    const prompt = body.prompt.trim().slice(0, 4000);

    // Respuesta en flujo: el chat la pinta palabra a palabra. Las cabeceras van
    // antes de tocar Gemini para que el primer token no espere al modelo.
    if (body.stream === true) {
      res.status(200);
      res.setHeader("content-type", "text/event-stream; charset=utf-8");
      res.setHeader("cache-control", "no-cache, no-transform");
      res.setHeader("connection", "keep-alive");
      // Sin esto, el proxy de turno acumula el cuerpo y lo suelta de golpe.
      res.setHeader("x-accel-buffering", "no");
      res.setHeader("access-control-allow-origin", "*");
      res.flushHeaders?.();

      const emit = (event: Record<string, unknown>) => {
        if (res.writableEnded) return;
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      };

      try {
        await runAgentStream(prompt, caller, emit);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Error del agente";
        emit({ type: "error", message });
      }
      res.end();
      return;
    }

    try {
      return send(json(await runAgent(prompt, caller)));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Error del agente";
      return send(json({ error: message }, /Límite|quota|429/i.test(message) ? 429 : 502));
    }
  }

  if (body.method) {
    // Listar y ejecutar herramientas gratuitas no gasta credenciales, pero
    // tampoco regala un ariete: el anónimo tiene su propio cubo por IP.
    if (!caller.userId && !withinQuota(`anon:${caller.ip}`)) {
      return send(json({ error: "Demasiadas peticiones; reintenta en unos segundos" }, 429));
    }
    return send(await handleJsonRpc(body, caller));
  }

  return send(json({ error: "Se esperaba una petición JSON-RPC o { prompt }" }, 400));
}

function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
