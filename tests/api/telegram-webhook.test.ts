import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { deriveWebhookSecret } from "../../api/_shared/webhook-secret";
import { splitForTelegram, toTelegramHtml } from "../../api/telegram-webhook";

/**
 * Contrato del webhook, cerrado por defecto:
 *
 *   - sin token del bot no hay secreto derivado → 401 y no se gasta nada
 *   - con token → sólo pasa `x-telegram-bot-api-secret-token` exacto, que es
 *     el HMAC del token: `TELEGRAM_WEBHOOK_SECRET` ya no existe
 *   - en cada arranque se re-registra el webhook (una vez por instancia) para
 *     que un alta antigua sin firma empiece a firmar
 *   - la respuesta del modelo llega al chat como mensaje de Telegram
 *
 * Antes se atendía sin secreto «para que el bot no quedara mudo»; el precio era
 * que cualquiera con la URL gastaba cuota de IA y de Manus.
 */
const SECRET = deriveWebhookSecret("test-token");
const FIRMA = { "x-telegram-bot-api-secret-token": SECRET };

const SSE = [
  'data: {"choices":[{"delta":{"content":"hola desde el núcleo"}}]}',
  "",
  "data: [DONE]",
  "",
].join("\n");

interface Call {
  status: number;
  body: string;
}

/** Carga el handler con un entorno concreto (lee process.env al importarse). */
async function load(env: Record<string, string>) {
  vi.resetModules();
  process.env.TELEGRAM_BOT_TOKEN = env.TELEGRAM_BOT_TOKEN ?? "";
  // La variable que antes había que poner ya no se lee: se deja borrada para
  // que ninguna prueba pueda pasar por haberla definido.
  delete process.env.TELEGRAM_WEBHOOK_SECRET;
  if (env.VERCEL_ENV) process.env.VERCEL_ENV = env.VERCEL_ENV;
  else delete process.env.VERCEL_ENV;
  const module = await import("../../api/telegram-webhook");
  return module.default as unknown as (
    req: unknown,
    res: unknown,
  ) => Promise<unknown>;
}

function invoke(
  handler: (req: unknown, res: unknown) => Promise<unknown>,
  body: unknown,
  headers: Record<string, string> = {},
  method = "POST",
): Promise<Call> {
  return new Promise((resolve) => {
    const req = {
      method,
      body,
      headers,
      socket: { remoteAddress: "198.51.100.4" },
    };
    const res = {
      statusCode: 0,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      send(payload: string) {
        resolve({ status: this.statusCode, body: payload });
      },
      json(payload: unknown) {
        resolve({ status: this.statusCode, body: JSON.stringify(payload) });
      },
      end() {
        resolve({ status: this.statusCode, body: "" });
      },
    };
    void handler(req, res);
  });
}

const update = (text: string) => ({
  update_id: 1,
  message: {
    message_id: 7,
    date: 1_700_000_000,
    chat: { id: 4242, type: "private" },
    from: { id: 4242, is_bot: false, first_name: "Tester" },
    text,
  },
});

const TELEGRAM_OK = (result: unknown) =>
  new Response(JSON.stringify({ ok: true, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

/** Telegram responde ok a sendMessage; la función de chat responde un SSE. */
function stubNetwork(
  webhookUrl = "https://aitor.alienflow.space/api/telegram-webhook",
  sse = SSE,
) {
  const fetchMock = vi.fn(async (url: string) => {
    if (typeof url === "string" && url.includes("/getMe")) {
      return TELEGRAM_OK({ id: 7_000_001, username: "Alien69Bot", first_name: "AI Tor" });
    }
    if (typeof url === "string" && url.includes("/getWebhookInfo")) {
      return TELEGRAM_OK({ url: webhookUrl, pending_update_count: 0 });
    }
    if (typeof url === "string" && url.includes("/setWebhook")) {
      return TELEGRAM_OK(true);
    }
    if (typeof url === "string" && url.includes("/sendMessage")) {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (typeof url === "string" && url.includes("/sendChatAction")) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  // A workstation may have a real service key: tests must not inherit it.
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.TELEGRAM_WEBHOOK_SECRET;
});

describe("formato de los mensajes", () => {
  it("convierte el markdown del modelo al HTML que Telegram acepta", () => {
    // El modelo contesta con Markdown normal y bloques ```; el bot enviaba con
    // `parse_mode: "Markdown"` (legacy), que no entiende ninguno de los dos y
    // devolvía 400.
    expect(toTelegramHtml("**Hola** y `code`")).toBe("<b>Hola</b> y <code>code</code>");
    expect(toTelegramHtml("```text\nHOLA\n```")).toBe("<pre>HOLA</pre>");
    expect(toTelegramHtml("```\nSIN CERRAR")).toBe("<pre>SIN CERRAR</pre>");
    expect(toTelegramHtml("# Título")).toBe("<b>Título</b>");
  });

  it("escapa el HTML que venga del modelo en vez de inyectarlo", () => {
    expect(toTelegramHtml("<script>alert(1)</script>")).toBe("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(toTelegramHtml("a & b")).toBe("a &amp; b");
  });

  it("trocea por párrafos sin perderse texto", () => {
    const text = ["uno".repeat(400), "dos".repeat(400), "tres".repeat(400)].join("\n\n");
    const parts = splitForTelegram(text, 3800);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.length <= 3800)).toBe(true);
    expect(parts.join(" ").replace(/\s+/g, "")).toBe(text.replace(/\s+/g, ""));
  });
});

describe("webhook de Telegram", () => {
  it("la respuesta del modelo sale como HTML, no como Markdown legacy", async () => {
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: "```text\nHOLA\n```\n**negrita**" } }] })}`,
      "",
      "data: [DONE]",
      "",
    ].join("\n");
    const fetchMock = stubNetwork(undefined, sse);
    const handler = await load({ TELEGRAM_BOT_TOKEN: "test-token" });

    await invoke(handler, update("hola"), FIRMA);

    const sent = fetchMock.mock.calls.filter(([url]) => String(url).includes("/sendMessage"));
    const [, init] = sent[0] as unknown as [string, RequestInit];
    const payload = JSON.parse(String(init.body));
    expect(payload.parse_mode).toBe("HTML");
    expect(payload.text).toContain("<pre>HOLA</pre>");
    expect(payload.text).toContain("<b>negrita</b>");
    expect(payload.text).not.toContain("```");
    expect(payload.text).not.toContain("**");
  });

  it("sin `TELEGRAM_WEBHOOK_SECRET` el bot sigue verificando con el derivado", async () => {
    // El caso de #175 fijaba «sin variable → 401». Con una sola fuente ya no hay
    // variable que falte: el secreto sale del token, así que la misma entrega
    // que antes se rechazaba ahora se atiende. Y si alguien deja la variable en
    // el entorno, no cambia nada: el handler no la lee.
    const fetchMock = stubNetwork();
    process.env.TELEGRAM_WEBHOOK_SECRET = "variable-que-ya-no-se-lee";
    const handler = await load({ TELEGRAM_BOT_TOKEN: "test-token" });

    const { status } = await invoke(handler, update("hola"), FIRMA);

    expect(status).toBe(200);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/sendMessage"))).toBe(true);
  });

  it("sin token del bot no hay secreto: no se procesa ninguna entrega", async () => {
    const fetchMock = stubNetwork();
    const handler = await load({ TELEGRAM_BOT_TOKEN: "" });

    // Aunque llegue una firma, sin token no hay con qué compararla.
    const { status } = await invoke(handler, update("hola"), FIRMA);

    expect(status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("una entrega sin firma se rechaza sin gastar cuota", async () => {
    const fetchMock = stubNetwork();
    const handler = await load({ TELEGRAM_BOT_TOKEN: "test-token" });

    const { status } = await invoke(handler, update("hola"));

    expect(status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("una firma distinta también se rechaza", async () => {
    stubNetwork();
    const handler = await load({ TELEGRAM_BOT_TOKEN: "test-token" });

    const { status } = await invoke(handler, update("hola"), {
      "x-telegram-bot-api-secret-token": "otro",
    });

    expect(status).toBe(401);
  });

  it("con la firma derivada el mensaje se contesta", async () => {
    const fetchMock = stubNetwork();
    const handler = await load({ TELEGRAM_BOT_TOKEN: "test-token" });

    const { status } = await invoke(handler, update("hola"), FIRMA);

    expect(status).toBe(200);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/sendMessage"))).toBe(true);
  });

  it("/start contesta sin llamar al modelo", async () => {
    const fetchMock = stubNetwork();
    const handler = await load({ TELEGRAM_BOT_TOKEN: "test-token" });

    const { status } = await invoke(handler, update("/start"), FIRMA);

    expect(status).toBe(200);
    // Sólo sendMessage: el saludo es texto fijo, no consume IA.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/sendMessage");
  });

  it("el diagnóstico GET devuelve el estado real del webhook sin exponer secretos", async () => {
    stubNetwork();
    const handler = await load({ TELEGRAM_BOT_TOKEN: "test-token", VERCEL_ENV: "production" });

    const { status, body } = await invoke(handler, null, {}, "GET");

    expect(status).toBe(200);
    const payload = JSON.parse(body);
    expect(payload.bot.username).toBe("Alien69Bot");
    // El campo del GET sigue siendo el mismo: dice si hay secreto con el que
    // verificar, y ahora eso es «hay token».
    expect(payload.secretConfigured).toBe(true);
    expect(payload.webhook.matchesExpected).toBe(true);
    // Con secreto se vuelve a registrar a propósito: `getWebhookInfo` no dice
    // con qué `secret_token` se dio de alta.
    expect(payload.registration).toBe("registrado-con-secreto");
    expect(body).not.toContain("test-token");
    expect(body).not.toContain(SECRET);
  });

  it("sin token el diagnóstico explica que falta el token, no hay secreto", async () => {
    stubNetwork();
    const handler = await load({});

    const { status, body } = await invoke(handler, null, {}, "GET");

    expect(status).toBe(500);
    expect(JSON.parse(body).error).toContain("TELEGRAM_BOT_TOKEN");
  });

  it("si la URL registrada no es la buena, el diagnóstico la corrige con el secreto derivado", async () => {
    const fetchMock = stubNetwork("https://viejo.example/hook");
    const handler = await load({ TELEGRAM_BOT_TOKEN: "test-token", VERCEL_ENV: "production" });

    const { status, body } = await invoke(handler, null, {}, "GET");

    expect(status).toBe(200);
    expect(JSON.parse(body).registration).toBe("registrado-con-secreto");
    const set = fetchMock.mock.calls.find(([url]) => String(url).includes("/setWebhook"));
    expect(set).toBeDefined();
    const sent = JSON.parse(String((set![1] as RequestInit).body));
    expect(sent.url).toBe("https://aitor.alienflow.space/api/telegram-webhook");
    // Registro y verificación salen del mismo cálculo: lo que se registra es
    // exactamente lo que luego se compara en la cabecera.
    expect(sent.secret_token).toBe(SECRET);
  });

  it("el alta con secreto no depende de lo que diga `getWebhookInfo`", async () => {
    // Con token hay secreto derivado, así que el alta se hace con firma y su
    // resultado queda memoizado. `getWebhookInfo` no dice con qué `secret_token`
    // se registró, así que el memo es la única fuente posible: antes este caso
    // esperaba «sin-secreto» y «ya-registrado», que describían el mundo en el
    // que el secreto era una variable opcional.
    const handler = await load({ TELEGRAM_BOT_TOKEN: "test-token" });

    // Primera lectura: `getWebhookInfo` cae, así que no hay URL que comparar.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/getMe")) {
          return TELEGRAM_OK({ id: 1, username: "Alien69Bot" });
        }
        if (String(url).includes("/getWebhookInfo")) {
          return new Response("caído", { status: 502 });
        }
        return TELEGRAM_OK(true);
      }),
    );
    const first = JSON.parse((await invoke(handler, null, {}, "GET")).body);
    expect(first.registration).toBe("registrado-con-secreto");
    expect(first.webhook).toBeNull();

    // Segunda: Telegram ya informa la URL buena; el memo no cambia el veredicto.
    stubNetwork();
    const second = JSON.parse((await invoke(handler, null, {}, "GET")).body);
    expect(second.webhook.matchesExpected).toBe(true);
    expect(second.registration).toBe("registrado-con-secreto");
  });

  it("un despliegue de preview no roba el webhook de producción", async () => {
    const fetchMock = stubNetwork("https://viejo.example/hook");
    const handler = await load({ TELEGRAM_BOT_TOKEN: "test-token", VERCEL_ENV: "preview" });

    const { status, body } = await invoke(handler, null, {}, "GET");

    expect(status).toBe(200);
    expect(JSON.parse(body).registration).toBe("no-produccion");
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/setWebhook"))).toBe(false);
  });
});
