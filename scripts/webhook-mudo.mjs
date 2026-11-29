#!/usr/bin/env node
/**
 * ¿El bot está mudo?
 *
 * Un bot mudo no falla: el webhook es fail-closed, así que contesta 401 a cada
 * entrega y Telegram anota el error en `getWebhookInfo`. Nadie se entera hasta
 * que alguien escribe y no recibe respuesta, y eso puede tardar horas.
 *
 * Esta sonda convierte las dos señales en un código de salida que el workflow
 * lee para abrir un issue:
 *
 *   - `secretConfigured: false` → el handler no tiene `TELEGRAM_WEBHOOK_SECRET`
 *     y rechaza todo (fail-closed, a propósito).
 *   - `webhook.lastErrorMessage` con un 401 → Telegram ya ha recibido ese 401.
 *
 * Uso:
 *   node scripts/webhook-mudo.mjs
 *   node scripts/webhook-mudo.mjs --json   # informe completo, para el issue
 *
 * Variables:
 *   PUBLIC_URL   por defecto https://aitor.alienflow.space
 *
 * Códigos de salida: 0 sano · 1 mudo · 2 no se pudo dictaminar (la sonda no
 * llegó a mirar: no es lo mismo que estar mudo, y no debe abrir un issue del
 * webhook). Nunca se leen ni se imprimen claves: el informe GET sólo devuelve
 * booleanos y el nombre del bot.
 */

const PUBLIC_URL = (process.env.PUBLIC_URL || "https://aitor.alienflow.space").replace(/\/+$/, "");
const asJson = new Set(process.argv.slice(2)).has("--json");

/**
 * Las dos formas de estar mudo, en un solo sitio para poder probarlas sin red.
 * Lista vacía = el webhook acepta lo que le manda Telegram.
 */
export function motivosDeMudez(payload) {
  const motivos = [];

  if (payload.secretConfigured === false) {
    motivos.push(
      "sin TELEGRAM_WEBHOOK_SECRET: el webhook es fail-closed y contesta 401 a toda entrega",
    );
  }

  const lastError = payload.webhook?.lastErrorMessage;
  if (typeof lastError === "string" && /\b401\b/.test(lastError)) {
    motivos.push(`Telegram registró un 401 en el último envío: ${lastError}`);
  }

  return motivos;
}

async function main() {
  const url = `${PUBLIC_URL}/api/telegram-webhook`;

  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  } catch (error) {
    const motivo = error instanceof Error ? error.message : String(error);
    console.log(`no se pudo consultar ${url}: ${motivo}`);
    process.exitCode = 2;
    return;
  }

  const payload = await response.json().catch(() => null);
  if (response.status !== 200 || !payload || payload.ok !== true) {
    // Un endpoint caído o una respuesta que ya no es la esperada no es «mudo»:
    // la salud del servicio tiene su propia comprobación, y este issue tiene
    // que hablar sólo del webhook.
    console.log(`HTTP ${response.status} en ${url}: no se puede dictaminar`);
    process.exitCode = 2;
    return;
  }

  const motivos = motivosDeMudez(payload);
  const veredicto = {
    url: PUBLIC_URL,
    mute: motivos.length > 0,
    motivos,
    secretConfigured: payload.secretConfigured ?? null,
    registration: payload.registration ?? null,
    lastErrorMessage: payload.webhook?.lastErrorMessage ?? null,
  };

  if (asJson) {
    console.log(JSON.stringify(veredicto, null, 2));
  } else if (veredicto.mute) {
    for (const motivo of motivos) console.log(`MUDO: ${motivo}`);
  } else {
    console.log(`sano: ${payload.registration ?? "sin registro"}`);
  }

  process.exitCode = veredicto.mute ? 1 : 0;
}

if (process.argv[1] && process.argv[1].endsWith("webhook-mudo.mjs")) {
  await main();
}
