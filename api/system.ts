/**
 * Router único para /api/health y /api/csp-report (rewrites en vercel.json).
 * Consolida dos funciones serverless en una por el límite de 12 del plan Hobby.
 */
import health from "./_shared/handlers/health.js";
import cspReport from "./_shared/handlers/csp-report.js";
import voiceSession from "./_shared/handlers/voice-session.js";
import type { ApiRequest, ApiResponse } from "./_shared/types.js";

export const maxDuration = 15;

export default async function handler(
  req: ApiRequest,
  res: ApiResponse,
): Promise<void> {
  const url = new URL(req.url || "/api/system", "https://localhost");
  const route = url.searchParams.get("route") || url.pathname.split("/").pop();
  if (route === "csp-report") return cspReport(req, res);
  if (route === "voice-session") return voiceSession(req, res);
  return health(req, res);
}
