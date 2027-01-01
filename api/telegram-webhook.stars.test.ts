import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deriveWebhookSecret } from "./_shared/webhook-secret";

const FIRMA = deriveWebhookSecret("123:token-de-prueba");
type Handler = (req: unknown, res: unknown) => Promise<unknown>;
const response = (status: number, text: string) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => "application/json" },
  text: async () => text,
  json: async () => JSON.parse(text),
});
function mockRes() {
  let status = 0;
  const res = { status(code: number) { status = code; return res; }, json() { return res; }, send() { return res; } };
  return { res, status: () => status };
}
const req = (body: unknown) => ({ method: "POST", body, headers: { host: "localhost", "x-telegram-bot-api-secret-token": FIRMA } });
const payment = {
  update_id: 10,
  message: {
    chat: { id: 42 }, from: { id: 42 },
    successful_payment: { currency: "XTR", total_amount: 50, invoice_payload: "aitor-stars:v2:credits:42:50:100:0", telegram_payment_charge_id: "charge-1" },
  },
};

describe("webhook Telegram Stars", () => {
  const keys = ["TELEGRAM_BOT_TOKEN", "TELEGRAM_STARS_ENABLED", "TELEGRAM_STARS_CREDITS_PRICE_XTR", "TELEGRAM_STARS_CREDITS_AMOUNT", "TELEGRAM_STARS_PREMIUM_PRICE_XTR", "TELEGRAM_STARS_PREMIUM_DAYS", "AUTH_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
  beforeEach(() => {
    Object.assign(process.env, {
      TELEGRAM_BOT_TOKEN: "123:token-de-prueba", TELEGRAM_STARS_ENABLED: "true",
      TELEGRAM_STARS_CREDITS_PRICE_XTR: "50", TELEGRAM_STARS_CREDITS_AMOUNT: "100",
      TELEGRAM_STARS_PREMIUM_PRICE_XTR: "500", TELEGRAM_STARS_PREMIUM_DAYS: "30",
      AUTH_SUPABASE_URL: "https://own.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-test",
    });
    vi.resetModules();
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); for (const k of keys) delete process.env[k]; });

  async function setup(grantStatuses: number[]) {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
      const target = String(url);
      const body = JSON.parse(String(init?.body ?? "{}"));
      calls.push({ url: target, body });
      if (target.includes("grant_telegram_star_payment")) return response(grantStatuses.shift() ?? 200, "{}");
      return response(200, '{"ok":true,"result":true}');
    }));
    const handler = (await import("./telegram-webhook")).default as unknown as Handler;
    return { handler, calls };
  }

  it("rechaza pre-checkout con importe no aprobado", async () => {
    const { handler, calls } = await setup([]);
    const { res, status } = mockRes();
    await handler(req({ pre_checkout_query: { id: "q1", from: { id: 42 }, currency: "XTR", total_amount: 999, invoice_payload: "aitor-stars:v1:credits:42" } }), res);
    expect(status()).toBe(200);
    expect(calls.find((c) => c.url.includes("answerPreCheckoutQuery"))?.body.ok).toBe(false);
  });

  it("entrega successful_payment y confirma al comprador", async () => {
    const { handler, calls } = await setup([200]);
    const { res, status } = mockRes();
    await handler(req(payment), res);
    expect(status()).toBe(200);
    expect(calls.filter((c) => c.url.includes("grant_telegram_star_payment"))).toHaveLength(1);
    expect(calls.some((c) => c.url.includes("sendMessage"))).toBe(true);
  });

  it("grant fallido devuelve 500 y el reintento con mismo charge id entrega", async () => {
    const { handler, calls } = await setup([500, 200, 200]);
    const first = mockRes(); await handler(req(payment), first.res);
    expect(first.status()).toBe(500);
    const retry = mockRes(); await handler(req(payment), retry.res);
    expect(retry.status()).toBe(200);
    const duplicate = mockRes(); await handler(req(payment), duplicate.res);
    expect(duplicate.status()).toBe(200);
    const grants = calls.filter((c) => c.url.includes("grant_telegram_star_payment"));
    expect(grants).toHaveLength(3);
    expect(grants.every((c) => c.body.p_charge_id === "charge-1")).toBe(true);
  });
});
