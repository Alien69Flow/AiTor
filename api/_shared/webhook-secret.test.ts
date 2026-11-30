import { describe, expect, it } from "vitest";

import {
  WEBHOOK_SECRET_CONTEXT,
  WEBHOOK_SECRET_PATTERN,
  deriveWebhookSecret,
  webhookSecretFor,
} from "./webhook-secret";

const TOKEN = "123456789:AAH-abcdefghijklmnopqrstuvwxyz012345";

/** Un token de Telegram de verdad tiene `:` dentro: si acabara en el secreto, el patrón lo rechaza. */
const OTRO_TOKEN = "987654321:AAF-zyxwvutsrqponmlkjihgfedcba987654";

describe("deriveWebhookSecret", () => {
  it("produce algo que Telegram acepta como secret_token", () => {
    const secret = deriveWebhookSecret(TOKEN);

    expect(WEBHOOK_SECRET_PATTERN.test(secret)).toBe(true);
    // HMAC-SHA256 en hex: 32 bytes, 64 caracteres. Si cambia el algoritmo o la
    // codificación, esto falla antes de que falle un 401 en producción.
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
  });

  it("es determinista: el mismo token da el mismo secreto en cada arranque", () => {
    // De esto depende registrar una vez y verificar para siempre. Con un salt o
    // un `Math.random` el bot quedaría mudo tras cada despliegue.
    expect(deriveWebhookSecret(TOKEN)).toBe(deriveWebhookSecret(TOKEN));
  });

  it("no es el token ni lo contiene, y cada token da un secreto distinto", () => {
    const secret = deriveWebhookSecret(TOKEN);

    expect(secret).not.toContain(TOKEN);
    expect(deriveWebhookSecret(OTRO_TOKEN)).not.toBe(secret);
  });

  it("el contexto está fijado: cambiarlo invalida los webhooks ya registrados", () => {
    // `scripts/telegram-webhook.mjs` repite esta construcción con node:crypto
    // porque un .mjs no puede importar TypeScript. Esta línea es el contrato
    // entre los dos: si alguien toca el contexto, que sea a propósito y
    // re-registrando, no de refilón.
    expect(WEBHOOK_SECRET_CONTEXT).toBe("aitor:telegram-webhook:secret:v1");
  });
});

describe("webhookSecretFor", () => {
  it("sin token no hay secreto: la puerta sigue cerrada", () => {
    // El caso que no puede romperse al derivar. `null` es el 401 de siempre.
    expect(webhookSecretFor(undefined)).toBeNull();
    expect(webhookSecretFor("")).toBeNull();
    expect(webhookSecretFor("  \n")).toBeNull();
  });

  it("con token devuelve el derivado, recortando espacios", () => {
    expect(webhookSecretFor(TOKEN)).toBe(deriveWebhookSecret(TOKEN));
    expect(webhookSecretFor(`  ${TOKEN}\n`)).toBe(deriveWebhookSecret(TOKEN));
  });

  it("una sola fuente: `TELEGRAM_WEBHOOK_SECRET` no se lee ni se mezcla", () => {
    // El fallo original era de configuración: una variable que faltaba. Ahora no
    // hay variable que poner, así que tampoco puede faltar. Si alguien la deja
    // en el entorno, no cambia nada: no hay precedencia que aplicar.
    process.env.TELEGRAM_WEBHOOK_SECRET = "secreto-a-mano";
    try {
      expect(webhookSecretFor(TOKEN)).toBe(deriveWebhookSecret(TOKEN));
      expect(webhookSecretFor(TOKEN)).not.toBe("secreto-a-mano");
    } finally {
      delete process.env.TELEGRAM_WEBHOOK_SECRET;
    }
  });

  it("el módulo no expone otra resolución: nada de precedencia ni de source", async () => {
    const module = await import("./webhook-secret");

    // Si vuelve a aparecer un `resolveWebhookSecret` que devuelve
    // `{ secret, source }`, es que la segunda fuente ha regresado.
    expect(Object.keys(module).sort()).toEqual([
      "WEBHOOK_SECRET_CONTEXT",
      "WEBHOOK_SECRET_PATTERN",
      "deriveWebhookSecret",
      "webhookSecretFor",
    ]);
  });
});
