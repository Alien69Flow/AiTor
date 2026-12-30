/**
 * GET /api/voice-session — URL firmada ElevenLabs Conversational AI.
 * La clave vive solo en servidor (ELEVENLABS_API_KEY); nunca VITE_ ni cliente.
 * Sin ELEVENLABS_AGENT_ID/API_KEY responde 503 configured:false, sin inventar.
 */
import { applyCors } from "../cors.js";
import { sendJson } from "../http.js";
import { checkRateLimit } from "../rate-limit.js";
import { header, type ApiRequest, type ApiResponse } from "../types.js";

export type FetchLike = typeof fetch;

export async function voiceSession(
  req: ApiRequest,
  res: ApiResponse,
  fetchImpl: FetchLike = fetch,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  if (applyCors(req, res, { methods: "GET, OPTIONS" })) return;
  if (req.method && req.method !== "GET") {
    sendJson(req, res, 405, { error: "Method not allowed", configured: false }, { cache: "no-store" });
    return;
  }
  const apiKey = env.ELEVENLABS_API_KEY?.trim();
  const agentId = env.ELEVENLABS_AGENT_ID?.trim();
  if (!apiKey || !agentId) {
    sendJson(req, res, 503, {
      configured: false,
      missing: [!apiKey && "ELEVENLABS_API_KEY", !agentId && "ELEVENLABS_AGENT_ID"].filter(Boolean),
    }, { cache: "no-store" });
    return;
  }
  // La URL firmada gasta la cuota de voz del despliegue: solo con sesión
  // verificada del proyecto de identidad y con límite por usuario. CORS no
  // detiene a un cliente que omite Origin, así que no es la defensa.
  const authUrl = (env.AUTH_SUPABASE_URL || env.VITE_AUTH_SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const authKey = (env.AUTH_SUPABASE_PUBLISHABLE_KEY || env.VITE_AUTH_SUPABASE_PUBLISHABLE_KEY || "").trim();
  const token = header(req, "authorization").replace(/^Bearer\s+/i, "").trim();
  if (!authUrl || !authKey || !token) {
    sendJson(req, res, 401, { configured: true, error: "Sesión requerida" }, { cache: "no-store" });
    return;
  }
  let userId = "";
  try {
    const who = await fetchImpl(`${authUrl}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: authKey },
    });
    if (who.ok) {
      const user = (await who.json()) as { id?: unknown };
      if (typeof user.id === "string") userId = user.id;
    }
  } catch {
    userId = "";
  }
  if (!userId) {
    sendJson(req, res, 401, { configured: true, error: "Sesión no válida" }, { cache: "no-store" });
    return;
  }
  const allowed = await checkRateLimit(req, res, {
    name: "voice-session",
    limit: 5,
    windowSec: 3600,
    failClosed: true,
    identifier: userId,
  });
  if (!allowed) return;
  try {
    const upstream = await fetchImpl(
      `https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(agentId)}`,
      { headers: { "xi-api-key": apiKey } },
    );
    if (!upstream.ok) {
      sendJson(req, res, 502, { configured: true, error: "ElevenLabs upstream error", status: upstream.status }, { cache: "no-store" });
      return;
    }
    const data = (await upstream.json()) as { signed_url?: string };
    if (!data.signed_url) {
      sendJson(req, res, 502, { configured: true, error: "ElevenLabs did not return signed_url" }, { cache: "no-store" });
      return;
    }
    sendJson(req, res, 200, { configured: true, signed_url: data.signed_url }, { cache: "no-store" });
  } catch {
    sendJson(req, res, 502, { configured: true, error: "ElevenLabs unreachable" }, { cache: "no-store" });
  }
}

export default voiceSession;
