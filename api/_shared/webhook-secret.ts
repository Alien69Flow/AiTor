/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Secreto del webhook de Telegram, derivado del token del bot.
 *
 * `setWebhook` firma cada entrega con un `secret_token` que llega en la cabecera
 * `x-telegram-bot-api-secret-token`, y el handler contesta 401 a lo que no traiga
 * una firma valida. Es fail-closed a proposito: es la unica puerta a un endpoint
 * que gasta cuota de IA.
 *
 * El fallo que dejo al bot mudo durante dias fue de configuracion, no de codigo:
 * `TELEGRAM_WEBHOOK_SECRET` no estaba en Vercel, el handler rechazaba cada
 * entrega con 401 y Telegram lo anotaba en silencio. Aqui hay **una sola
 * fuente**: el secreto se deriva del token del bot con HMAC-SHA256, y ese token
 * el despliegue ya lo tiene porque sin el bot no habla con nadie. No hay
 * variable aparte, ni precedencia entre dos valores, ni un `secretSource` que
 * pueda contradecir al que de verdad se usa.
 *
 * Lo que NO cambia: sin secreto no se acepta nada. Sin token no hay derivacion,
 * `webhookSecretFor` devuelve `null` y la puerta sigue contestando 401. Derivar
 * no es abrir: no hay fail-open, ni cuota anonima, ni rama que acepte una
 * entrega sin firma.
 *
 * Registro y verificacion tienen que derivar exactamente lo mismo.
 * `api/telegram-webhook.ts` importa esta funcion, y
 * `scripts/telegram-webhook.mjs` repite la construccion con `node:crypto`
 * porque un `.mjs` no puede importar TypeScript. Por eso el contexto lleva
 * version y una prueba lo fija: cambiarlo cambia todos los secretos y hay que
 * re-registrar el webhook.
 */
import { createHmac } from "node:crypto";

/** Lo que `setWebhook` acepta en `secret_token`: `A-Za-z0-9_-`, 1 a 256. */
export const WEBHOOK_SECRET_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

/**
 * Cadena de contexto del HMAC. Cambiarla cambia el secreto de todos los
 * despliegues, asi que es una migracion, no un detalle: hay que re-registrar.
 */
export const WEBHOOK_SECRET_CONTEXT = "aitor:telegram-webhook:secret:v1";

/**
 * Secreto derivado del token del bot.
 *
 * HMAC-SHA256 en hexadecimal: 64 caracteres de `[0-9a-f]`, que cumplen el
 * patron de Telegram. No es el token y no se puede deshacer (el HMAC va del
 * token al secreto, nunca al reves), asi que se puede registrar en un log sin
 * filtrar el bot. Es determinista: el mismo token da el mismo secreto en cada
 * arranque, que es lo que permite registrarlo una vez y verificarlo siempre.
 */
export function deriveWebhookSecret(botToken: string): string {
  return createHmac("sha256", botToken).update(WEBHOOK_SECRET_CONTEXT).digest("hex");
}

/**
 * El secreto del despliegue, o `null` si no hay token del que derivarlo.
 *
 * Es la unica funcion que decide: no mira `TELEGRAM_WEBHOOK_SECRET`, que deja
 * de existir. Un token vacio o en blanco no produce secreto, y el patron se
 * comprueba por si algun dia cambia la derivacion.
 */
export function webhookSecretFor(botToken: string | undefined): string | null {
  const token = (botToken ?? "").trim();
  if (!token) return null;
  const secret = deriveWebhookSecret(token);
  return WEBHOOK_SECRET_PATTERN.test(secret) ? secret : null;
}
