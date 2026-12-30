/**
 * Router único para /api/health, /api/csp-report, /api/voice-session y /api/cron/price-alerts (rewrites en vercel.json).
 * Consolida dos funciones serverless en una por el límite de 12 del plan Hobby.
 */
import health from "./_shared/handlers/health.js";
import cspReport from "./_shared/handlers/csp-report.js";
import voiceSession from "./_shared/handlers/voice-session.js";
import priceAlerts from "./_shared/handlers/price-alerts.js";
import type { ApiRequest, ApiResponse } from "./_shared/types.js";

export const maxDuration = 30;

export default async function handler(
  req: ApiRequest,
  res: ApiResponse,
): Promise<void> {
  const url = new URL(req.url || "/api/system", "https://localhost");
  const route = url.searchParams.get("route") || url.pathname.split("/").pop();
  if (route === "csp-report") return cspReport(req, res);
  if (route === "voice-session") return voiceSession(req, res);
  if (route === "price-alerts") return priceAlerts(req, res);
  return health(req, res);
}
