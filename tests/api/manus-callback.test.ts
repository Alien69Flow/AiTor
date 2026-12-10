import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import { splitForTelegram, toTelegramHtml } from "../../api/_shared/telegram-format";

/**
 * Contrato del callback de Manus.
 *
 * Lo que fija:
 *   - la entrega se verifica con la firma RSA-SHA256 de Manus, no con una
 *     cabecera que Manus no manda;
 *   - una firma inválida, vieja o ausente no llega a Telegram;
 *   - el resultado sale en HTML, como el webhook del bot, y no en Markdown
 *     legacy;
 *   - si Telegram devuelve 400 se reenvía el trozo sin formato;
 *   - la petición de prueba de Manus recibe 200.
 */

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PUBLIC_PEM = publicKey.export({ type: "spki", format: "pem" }).toString();
const HOST = "aitor.alienflow.space";
const PATH = "/api/manus-callback";

interface Call {
  status: number;
  body: string;
}

async function load(env: Record<string, string> = {}) {
  vi.resetModules();
  process.env.TELEGRAM_BOT_TOKEN = env.TELEGRAM_BOT_TOKEN ?? "test-token";
  process.env.MANUS_API_KEY = env.MANUS_API_KEY ?? "test-manus-key";
  process.env.MANUS_PUBLIC_KEY = env.MANUS_PUBLIC_KEY ?? PUBLIC_PEM;
  const module = await import("../../api/manus-callback");
  return module.default as unknown as (req: unknown, res: unknown) => Promise<unknown>;
}

function sign(rawBody: string, timestamp: number): string {
  const digest = createHash("sha256").update(rawBody).digest("hex");
  const signer = createSign("RSA-SHA256");
  signer.update(`${timestamp}.https://${HOST}${PATH}.${digest}`);
  signer.end();
  return signer.sign(privateKey, "base64");
}

function invoke(
  handler: (req: unknown, res: unknown) => Promise<unknown>,
  body: unknown,
  headers: Record<string, string> = {},
  method = "POST",
): Promise<Call> {
  return new Promise((resolve) => {
    const req = { method, body, url: PATH, headers: { host: HOST, ...headers } };
    const res = {
      statusCode: 0,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      send(payload: string) {
        resolve({ status: this.statusCode, body: payload });
        return this;
      },
      json(payload: unknown) {
        resolve({ status: this.statusCode, body: JSON.stringify(payload) });
        return this;
      },
    };
    void handler(req, res);
  });
}

const stopped = (content: string) =>
  JSON.stringify({
    event_type: "task_stopped",
    task_detail: {
      task_id: "task-1",
      stop_reason: "finish",
      message: content,
      attachments: [],
    },
  });

/** Telegram ok; Manus devuelve el mensaje del usuario con el chat_id dentro. */
function stubNetwork(sendStatus = 200) {
  const fetchMock = vi.fn(async (url: string) => {
    if (String(url).includes("task.listMessages")) {
      return new Response(
        JSON.stringify({ ok: true, data: [{ type: "user_message", user_message: { content: "[TELEGRAM_CHAT_ID:4242] hola" } }] }),
        { status: 200 },
      );
    }
    if (String(url).includes("/sendMessage")) {
      return new Response(JSON.stringify({ ok: sendStatus === 200 }), { status: sendStatus });
    }
    return new Response("[]", { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function sentMessages(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).includes("/sendMessage"))
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("callback de Manus", () => {
  it("el formateo es el del webhook del bot", () => {
    expect(toTelegramHtml("**Hola** y `code`")).toBe("<b>Hola</b> y <code>code</code>");
    expect(toTelegramHtml("```\nHOLA\n```")).toBe("<pre>HOLA</pre>");
    expect(toTelegramHtml("<script>x</script>")).toBe("&lt;script&gt;x&lt;/script&gt;");
    expect(splitForTelegram("uno dos tres", 3800)).toEqual(["uno dos tres"]);
  });

  it("con la firma de Manus manda el resultado en HTML", async () => {
    const fetchMock = stubNetwork();
    const handler = await load();
    const raw = stopped("Resultado con ```bloque``` y **negrita**");
    const timestamp = Math.floor(Date.now() / 1000);

    const { status } = await invoke(handler, raw, {
      "x-webhook-signature": sign(raw, timestamp),
      "x-webhook-timestamp": String(timestamp),
    });

    expect(status).toBe(200);
    const sent = sentMessages(fetchMock);
    expect(sent).toHaveLength(1);
    expect(sent[0].parse_mode).toBe("HTML");
    expect(String(sent[0].text)).toContain("<pre>bloque</pre>");
    expect(String(sent[0].text)).toContain("<b>negrita</b>");
    expect(String(sent[0].text)).not.toContain("```");
  });

  it("una firma que no cuadra no llega a Telegram", async () => {
    const fetchMock = stubNetwork();
    const handler = await load();
    const raw = stopped("hola");
    const timestamp = Math.floor(Date.now() / 1000);

    const { status } = await invoke(handler, raw, {
      "x-webhook-signature": "ZmFsc2E=",
      "x-webhook-timestamp": String(timestamp),
    });

    expect(status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sin cabeceras de firma tampoco pasa", async () => {
    const fetchMock = stubNetwork();
    const handler = await load();

    const { status } = await invoke(handler, stopped("hola"));

    expect(status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("una firma de hace más de 5 minutos se rechaza", async () => {
    stubNetwork();
    const handler = await load();
    const raw = stopped("hola");
    const old = Math.floor(Date.now() / 1000) - 600;

    const { status } = await invoke(handler, raw, {
      "x-webhook-signature": sign(raw, old),
      "x-webhook-timestamp": String(old),
    });

    expect(status).toBe(401);
  });

  it("la petición de prueba de Manus recibe 200 sin firma y no manda nada", async () => {
    const fetchMock = stubNetwork();
    const handler = await load();
    const raw = JSON.stringify({ event_type: "ping" });

    const { status } = await invoke(handler, raw);

    expect(status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("si Telegram devuelve 400 se reenvía el trozo sin formato", async () => {
    let sends = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("task.listMessages")) {
        return new Response(
          JSON.stringify({ ok: true, data: [{ type: "user_message", user_message: { content: "[TELEGRAM_CHAT_ID:4242] hola" } }] }),
          { status: 200 },
        );
      }
      if (String(url).includes("/sendMessage")) {
        sends += 1;
        // El primer intento (con HTML) falla; el segundo, sin formato, pasa.
        return sends === 1
          ? new Response("can't parse entities", { status: 400 })
          : new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response("[]", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const handler = await load();
    const raw = stopped("**negrita**");
    const timestamp = Math.floor(Date.now() / 1000);

    const { status } = await invoke(handler, raw, {
      "x-webhook-signature": sign(raw, timestamp),
      "x-webhook-timestamp": String(timestamp),
    });

    expect(status).toBe(200);
    const sent = sentMessages(fetchMock);
    expect(sent).toHaveLength(2);
    expect(sent[0].parse_mode).toBe("HTML");
    expect(sent[1].parse_mode).toBeUndefined();
    expect(String(sent[1].text)).toContain("negrita");
    expect(String(sent[1].text)).not.toContain("<b>");
  });
});
