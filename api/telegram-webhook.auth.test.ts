import { describe, expect, it, vi } from 'vitest';

/**
 * Autenticacion del webhook tal y como esta hoy en `main`.
 *
 * Fija lo que el handler hace de verdad, no lo que seria deseable: sin
 * `TELEGRAM_WEBHOOK_SECRET` el endpoint NO responde 401, acepta la entrega con
 * cuota por IP. El 401 aparece solo cuando el secreto esta configurado y la
 * cabecera falta o no coincide; el 500 aparece cuando falta el token del bot.
 * Cerrar el fail-open es el cambio de #200, y ese dia la primera expectativa
 * pasa a 401 y esta nota se borra.
 */

const BOT_TOKEN = '123456:TEST-token-para-la-suite-de-auth';
const SECRET = 'secreto-de-prueba_A-Za-z0-9-';

interface MockRes {
  statusCode: number;
  body: unknown;
  status(code: number): MockRes;
  setHeader(): MockRes;
  json(payload: unknown): MockRes;
  send(payload: unknown): MockRes;
}

function mockRes(): MockRes {
  const res: MockRes = {
    statusCode: 200,
    body: undefined,
    status(code) {
      res.statusCode = code;
      return res;
    },
    setHeader() {
      return res;
    },
    json(payload) {
      res.body = payload;
      return res;
    },
    send(payload) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

interface Env {
  botToken?: string;
  secret?: string;
}

/** Carga el handler con el entorno dado: sus constantes se leen al importar. */
async function load(env: Env) {
  vi.resetModules();
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_WEBHOOK_SECRET;
  delete process.env.VERCEL_ENV;
  if (env.botToken) process.env.TELEGRAM_BOT_TOKEN = env.botToken;
  if (env.secret) process.env.TELEGRAM_WEBHOOK_SECRET = env.secret;

  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});

  const mod = await import('./telegram-webhook');
  return mod.default as (req: unknown, res: unknown) => Promise<unknown>;
}

/**
 * POST con un cuerpo que no es un mensaje: pasa el control de acceso y sale
 * por el `200 OK` de cortesia, sin llamar a Telegram, a la IA ni a Manus.
 */
function post(headers: Record<string, string> = {}) {
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': '203.0.113.5',
      ...headers,
    },
    body: { update_id: 1 },
    socket: { remoteAddress: '203.0.113.5' },
  };
}

describe('webhook de Telegram: autenticacion', () => {
  it('sin TELEGRAM_WEBHOOK_SECRET acepta la entrega con 200, no 401', async () => {
    const handler = await load({ botToken: BOT_TOKEN });
    const res = mockRes();

    await handler(post(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('OK');
  });

  it('con TELEGRAM_WEBHOOK_SECRET y sin cabecera responde 401', async () => {
    const handler = await load({ botToken: BOT_TOKEN, secret: SECRET });
    const res = mockRes();

    await handler(post(), res);

    expect(res.statusCode).toBe(401);
    expect(res.body).toBe('Unauthorized');
  });

  it('con TELEGRAM_WEBHOOK_SECRET y cabecera distinta responde 401', async () => {
    const handler = await load({ botToken: BOT_TOKEN, secret: SECRET });
    const res = mockRes();

    await handler(post({ 'x-telegram-bot-api-secret-token': 'otro-valor' }), res);

    expect(res.statusCode).toBe(401);
  });

  it('con TELEGRAM_WEBHOOK_SECRET y la cabecera correcta responde 200', async () => {
    const handler = await load({ botToken: BOT_TOKEN, secret: SECRET });
    const res = mockRes();

    await handler(post({ 'x-telegram-bot-api-secret-token': SECRET }), res);

    expect(res.statusCode).toBe(200);
  });

  it('sin TELEGRAM_BOT_TOKEN responde 500, para que Telegram lo registre', async () => {
    const handler = await load({});
    const res = mockRes();

    await handler(post(), res);

    expect(res.statusCode).toBe(500);
  });

  it('la ruta sin firma corta con 429 al pasar la cuota por IP', async () => {
    const handler = await load({ botToken: BOT_TOKEN });
    let last = 0;

    // ANON_LIMIT_PER_MINUTE = 30: la 31 peticion de la misma IP se corta.
    for (let i = 0; i < 31; i += 1) {
      const res = mockRes();
      await handler(post(), res);
      last = res.statusCode;
    }

    expect(last).toBe(429);
  });
});
