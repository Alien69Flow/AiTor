import { describe, expect, it, vi } from "vitest";

vi.mock("./_shared/rate-limit.js", () => ({
  checkRateLimit: vi.fn(async () => true),
}));

import { voiceSession } from "./_shared/handlers/voice-session.js";

function mockRes() {
  const r: any = { statusCode: 0, body: undefined, headers: {} };
  r.status = (c: number) => { r.statusCode = c; return r; };
  r.json = (b: unknown) => { r.body = b; return r; };
  r.setHeader = (k: string, v: unknown) => { r.headers[k] = v; };
  r.end = () => r;
  return r;
}
const req: any = { method: "GET", headers: { origin: "https://aitor.alienflow.space" } };
const authedReq: any = {
  method: "GET",
  headers: { origin: "https://aitor.alienflow.space", authorization: "Bearer user-jwt" },
};
const env = {
  ELEVENLABS_API_KEY: "test-key",
  ELEVENLABS_AGENT_ID: "agent1",
  AUTH_SUPABASE_URL: "https://identity.example.test",
  AUTH_SUPABASE_PUBLISHABLE_KEY: "publishable",
} as any;

describe("voice-session ElevenLabs", () => {
  it("503 sin env, sin filtrar secretos", async () => {
    const res = mockRes();
    await voiceSession(req, res, vi.fn() as any, {} as any);
    expect(res.statusCode).toBe(503);
    expect(res.body.configured).toBe(false);
    expect(res.body.missing).toContain("ELEVENLABS_AGENT_ID");
  });
  it("401 sin sesión: la cuota de voz no es pública", async () => {
    const fetchImpl = vi.fn();
    const res = mockRes();
    await voiceSession(req, res, fetchImpl as any, env);
    expect(res.statusCode).toBe(401);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("devuelve signed_url con sesión verificada y clave solo en servidor", async () => {
    const fetchImpl = vi.fn(async (url: string, init: any) => {
      if (url.includes("/auth/v1/user")) {
        expect(init.headers.Authorization).toBe("Bearer user-jwt");
        return { ok: true, json: async () => ({ id: "user-1" }) };
      }
      expect(init.headers["xi-api-key"]).toBe("test-key");
      return { ok: true, json: async () => ({ signed_url: "wss://example.test/signed" }) };
    });
    const res = mockRes();
    await voiceSession(authedReq, res, fetchImpl as any, env);
    expect(res.statusCode).toBe(200);
    expect(res.body.signed_url).toContain("wss://");
    expect(JSON.stringify(res.body)).not.toContain("test-key");
  });
});
