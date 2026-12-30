/**
 * Router único para /api/bitnodes y /api/gdelt (rewrites en vercel.json).
 * Consolida dos funciones serverless en una por el límite de 12 del plan Hobby.
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import bitnodes from "./_shared/handlers/bitnodes.js";
import gdelt from "./_shared/handlers/gdelt.js";

export const maxDuration = 25;

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  const url = new URL(req.url || "/api/data", "https://localhost");
  const route = url.searchParams.get("route") || url.pathname.split("/").pop();
  if (route === "bitnodes") return bitnodes(req, res);
  return gdelt(req, res);
}
