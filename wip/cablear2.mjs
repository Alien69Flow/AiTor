/**
 * Parche temporal, segunda parte: las suites que mandaban el secreto fijo.
 *
 * `telegram-alerts`, `telegram-thread` y `telegram-knowledge` montaban la
 * cabecera `x-telegram-bot-api-secret-token` con un valor escrito a mano y
 * ponían `TELEGRAM_WEBHOOK_SECRET` en el entorno. Con el secreto derivado el
 * handler contesta 401 a ese valor, así que pasan a calcularlo con la misma
 * función que el handler. Se borra con el resto del andamiaje.
 */
import { readFileSync, writeFileSync } from "node:fs";

const H = (...lineas) => lineas.join("\n");

function cambiar(ruta, titulo, busca, pone, esperadas = 1) {
  const src = readFileSync(ruta, "utf8");
  const veces = src.split(busca).length - 1;
  if (veces !== esperadas) {
    console.error(`✖ ${ruta} · ${titulo}: esperaba ${esperadas} y hay ${veces}`);
    process.exit(1);
  }
  writeFileSync(ruta, src.split(busca).join(pone));
  console.log(`✔ ${ruta} · ${titulo}`);
}

const ALERTS = "tests/api/telegram-alerts.test.ts";

cambiar(
  ALERTS,
  "import de la derivación",
  H('import { createHmac } from "node:crypto";', 'import { afterEach, describe, expect, it, vi } from "vitest";'),
  H(
    'import { createHmac } from "node:crypto";',
    'import { afterEach, describe, expect, it, vi } from "vitest";',
    'import { deriveWebhookSecret } from "../../api/_shared/webhook-secret";',
  ),
);

cambiar(
  ALERTS,
  "firma derivada junto al token",
  'const TOKEN = "test-token";',
  H(
    'const TOKEN = "test-token";',
    '/** La firma que manda Telegram con ese token: el mismo cálculo que el handler. */',
    'const FIRMA = { "x-telegram-bot-api-secret-token": deriveWebhookSecret(TOKEN) };',
  ),
);

cambiar(ALERTS, "fuera la variable del entorno de prueba", '  process.env.TELEGRAM_WEBHOOK_SECRET = "secreto-de-prueba";\n', "");

cambiar(
  ALERTS,
  "cabecera con la firma derivada",
  '      headers: { "x-telegram-bot-api-secret-token": "secreto-de-prueba" },',
  '      headers: FIRMA,',
);

for (const ruta of ["api/telegram-knowledge.test.ts", "api/telegram-thread.test.ts"]) {
  cambiar(
    ruta,
    "import y firma derivada",
    'import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";',
    H(
      'import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";',
      'import { deriveWebhookSecret } from "./_shared/webhook-secret";',
      '',
      '/** La firma que manda Telegram con el token de prueba: el mismo cálculo que el handler. */',
      'const FIRMA = { "x-telegram-bot-api-secret-token": deriveWebhookSecret("123:token-de-prueba") };',
    ),
  );

  cambiar(
    ruta,
    "la variable sale de ENV_KEYS",
    '  "TELEGRAM_BOT_TOKEN",\n  "TELEGRAM_WEBHOOK_SECRET",\n',
    '  "TELEGRAM_BOT_TOKEN",\n',
  );

  cambiar(ruta, "fuera la variable del entorno de prueba", '  process.env.TELEGRAM_WEBHOOK_SECRET = "secreto-de-prueba";\n', "");

  cambiar(
    ruta,
    "cabecera con la firma derivada",
    '      headers: { host: "localhost", "x-telegram-bot-api-secret-token": "secreto-de-prueba" },',
    '      headers: { host: "localhost", "x-telegram-bot-api-secret-token": FIRMA },',
  );
}

console.log("✔ suites de alertas, hilo y conocimiento cableadas");
