import { describe, expect, it } from "vitest";

import {
  WEBHOOK_SECRET_CONTEXT,
  WEBHOOK_SECRET_PATTERN,
  deriveWebhookSecret,
  resolveWebhookSecret,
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
    expect(secret).toHaveLength(64);
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
  });

  it("es determinista: el mismo token da el mismo secreto en cada arranque", () => {
    // De esto depende registrar una vez y verificar para siempre. Con un salt o
    // un `Math.random` el bot quedaría mudo tras cada despliegue.
    expect(deriveWebhookSecret(TOKEN)).toBe(deriveWebhookSecret(TOKEN));
  });

  it("no es el token ni lo contiene, y cada token da un secreto distinto", () => {
    const secret = deriveWebhookSecret(TOKEN);

    expect(secret).not.toBe(TOKEN);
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

describe("resolveWebhookSecret", () => {
  it("sin variable ni token devuelve null: la puerta sigue cerrada", () => {
    // El caso que no puede romperse al derivar. `null` es el 401 de siempre.
    expect(resolveWebhookSecret({})).toBeNull();
    expect(resolveWebhookSecret({ TELEGRAM_WEBHOOK_SECRET: "", TELEGRAM_BOT_TOKEN: "  " })).toBeNull();
  });

  it("usa la variable cuando está puesta y es válida", () => {
    const resuelto = resolveWebhookSecret({ TELEGRAM_WEBHOOK_SECRET: "secreto-a-mano", TELEGRAM_BOT_TOKEN: TOKEN });

    expect(resuelto).toEqual({ secret: "secreto-a-mano", source: "env" });
  });

  it("deriva del token cuando la variable falta", () => {
    const resuelto = resolveWebhookSecret({ TELEGRAM_BOT_TOKEN: TOKEN });

    expect(resuelto).toEqual({ secret: deriveWebhookSecret(TOKEN), source: "derived" });
  });

  it("una variable inválida no bloquea la derivación: es el fallo mudo que se corrige", () => {
    // Con `:` dentro no vale como secret_token, y antes este estado dejaba al
    // handler sin secreto utilizable aunque el token estuviera puesto.
    for (const invalida of ["con espacios", "a:b", "ñ", "x".repeat(257)]) {
      expect(resolveWebhookSecret({ TELEGRAM_WEBHOOK_SECRET: invalida, TELEGRAM_BOT_TOKEN: TOKEN })).toEqual({
        secret: deriveWebhookSecret(TOKEN),
        source: "derived",
      });
    }
  });

  it("recorta espacios alrededor de la variable", () => {
    expect(resolveWebhookSecret({ TELEGRAM_WEBHOOK_SECRET: "  secreto-a-mano\n" })).toEqual({
      secret: "secreto-a-mano",
      source: "env",
    });
  });
});
