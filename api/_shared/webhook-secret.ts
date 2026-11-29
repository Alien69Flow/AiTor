/**
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Secreto del webhook de Telegram, derivado del token del bot.
 *
 * `setWebhook` firma cada entrega con un `secret_token` que llega en la cabecera
 * `x-telegram-bot-api-secret-token`, y el handler contesta 401 a lo que no traiga
 * una firma válida. Es fail-closed a propósito: es la única puerta a un endpoint
 * que gasta cuota de IA.
 *
 * El fallo que dejó al bot mudo durante días fue de configuración, no de código:
 * `TELEGRAM_WEBHOOK_SECRET` no estaba en Vercel, el handler rechazaba cada
 * entrega con 401 y Telegram lo anotaba en silencio. Aquí el secreto deja de
 * depender de esa variable: si falta, se deriva del token del bot con
 * HMAC-SHA256, y ese token el despliegue ya lo tiene porque sin él el bot no
 * habla con nadie.
 *
 * Lo que NO cambia: sin secreto no se acepta nada. Si no hay variable ni token,
 * `resolveWebhookSecret` devuelve `null` y la puerta sigue contestando 401.
 * Derivar no es abrir: no hay fail-open, ni cuota anónima, ni rama que acepte una
 * entrega sin firma.
 *
 * Registro y verificación tienen que derivar exactamente lo mismo. Esta función
 * es la fuente única: `api/telegram-webhook.ts` la importa tal cual, y
 * `scripts/telegram-webhook.mjs` repite la construcción con `node:crypto`
 * porque un `.mjs` no puede importar TypeScript. Por eso el contexto lleva
 * versión y una prueba lo fija: cambiarlo cambia todos los secretos y hay que
 * re-registrar el webhook.
 */
import { createHmac } from "node:crypto";

/** Lo que `setWebhook` acepta en `secret_token`: `A-Za-z0-9_-`, 1 a 256. */
export const WEBHOOK_SECRET_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

/**
 * Cadena de contexto del HMAC. Cambiarla cambia el secreto de todos los
 * despliegues, así que es una migración, no un detalle: hay que re-registrar.
 */
export const WEBHOOK_SECRET_CONTEXT = "aitor:telegram-webhook:secret:v1";

/** De dónde salió el secreto que se está usando. */
export type WebhookSecretSource = "env" | "derived";

export interface ResolvedWebhookSecret {
  secret: string;
  source: WebhookSecretSource;
}

/**
 * Secreto derivado del token del bot.
 *
 * HMAC-SHA256 en hexadecimal: 64 caracteres de `[0-9a-f]`, que cumplen el
 * patrón de Telegram. No es el token y no se puede deshacer (el HMAC va del
 * token al secreto, nunca al revés), así que se puede registrar en un log sin
 * filtrar el bot. Es determinista: el mismo token da el mismo secreto en cada
 * arranque, que es lo que permite registrarlo una vez y verificarlo siempre.
 */
export function deriveWebhookSecret(botToken: string): string {
  return createHmac("sha256", botToken).update(WEBHOOK_SECRET_CONTEXT).digest("hex");
}

/**
 * El secreto con el que se firma y se verifica, o `null` si no hay ninguno.
 *
 * Orden: `TELEGRAM_WEBHOOK_SECRET` válida y, si no, derivado de
 * `TELEGRAM_BOT_TOKEN`. Lo explícito manda, para que rotar el secreto a mano
 * siga siendo posible y para no invalidar un despliegue que ya lo tenga puesto.
 *
 * Una variable presente pero inválida (con espacios, con `:`, vacía) no bloquea
 * la derivación: es justo el caso que dejaba al bot mudo sin que nadie lo viera.
 */
export function resolveWebhookSecret(
  env: Record<string, string | undefined> = process.env,
): ResolvedWebhookSecret | null {
  const explicit = (env.TELEGRAM_WEBHOOK_SECRET ?? "").trim();
  if (WEBHOOK_SECRET_PATTERN.test(explicit)) {
    return { secret: explicit, source: "env" };
  }

  const botToken = (env.TELEGRAM_BOT_TOKEN ?? "").trim();
  if (!botToken) return null;

  return { secret: deriveWebhookSecret(botToken), source: "derived" };
}
