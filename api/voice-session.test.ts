import { describe, expect, it, vi } from "vitest";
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

describe("voice-session ElevenLabs", () => {
  it("503 sin env, sin filtrar secretos", async () => {
    const res = mockRes();
    await voiceSession(req, res, vi.fn() as any, {} as any);
    expect(res.statusCode).toBe(503);
    expect(res.body.configured).toBe(false);
    expect(res.body.missing).toContain("ELEVENLABS_AGENT_ID");
  });
  it("devuelve signed_url usando clave solo en servidor", async () => {
    const fetchImpl = vi.fn(async (_url: string, init: any) => {
      expect(init.headers["xi-api-key"]).toBe("test-key");
      return { ok: true, json: async () => ({ signed_url: "wss://example.test/signed" }) };
    });
    const res = mockRes();
    await voiceSession(req, res, fetchImpl as any, { ELEVENLABS_API_KEY: "test-key", ELEVENLABS_AGENT_ID: "agent1" } as any);
    expect(res.statusCode).toBe(200);
    expect(res.body.signed_url).toContain("wss://");
    expect(JSON.stringify(res.body)).not.toContain("test-key");
  });
});
