/**
 * Parche temporal del cableado del secreto derivado.
 *
 * La sesión que lo prepara no tiene shell, y `api/telegram-webhook.ts` son
 * 39 KB que no se pueden reescribir a mano sin arriesgar el resto del fichero.
 * Esto aplica los cambios por sustitución exacta (falla si una cadena no
 * aparece el número de veces esperado), y el workflow `wip-cablear.yml` corre
 * el mismo gate que `ci.yml` antes de commitear.
 *
 * Se borra en el commit siguiente al que lo aplica.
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

const HANDLER = "api/telegram-webhook.ts";

cambiar(
  HANDLER,
  "import del módulo",
  "import { createHmac, timingSafeEqual } from 'crypto';",
  H(
    "import { createHmac, timingSafeEqual } from 'crypto';",
    'import { webhookSecretFor } from "./_shared/webhook-secret.js";',
  ),
);

cambiar(
  HANDLER,
  "const del secreto de entorno → derivado",
  H(
    ' * Secreto compartido con Telegram (su `secret_token` al registrar el webhook).',
    ' *',
    ' * Obligatorio: sin un valor válido el endpoint no procesa ninguna actualización',
    ' * (401). Es público y gasta cuota de IA y de Manus. Telegram sólo acepta',
    ' * `A-Za-z0-9_-` de 1 a 256 caracteres en `secret_token`, así que un valor fuera',
    ' * de ese alfabeto se trata como ausente en vez de aceptar lo que llegue.',
    ' */',
    'const TELEGRAM_WEBHOOK_SECRET = (process.env.TELEGRAM_WEBHOOK_SECRET ?? "").trim();',
    'const WEBHOOK_SECRET_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;',
    '',
    '/** El secreto con el que se firma y se registra, o `null` si no sirve. */',
    'function webhookSecret(): string | null {',
    '  return WEBHOOK_SECRET_PATTERN.test(TELEGRAM_WEBHOOK_SECRET) ? TELEGRAM_WEBHOOK_SECRET : null;',
    '}',
  ),
  H(
    ' * Secreto compartido con Telegram (su `secret_token` al registrar el webhook).',
    ' *',
    ' * Una sola fuente: se deriva del token del bot con HMAC-SHA256',
    ' * (`api/_shared/webhook-secret.ts`). No hay variable aparte que poner ni',
    ' * precedencia que decidir, y `scripts/telegram-webhook.mjs` repite el mismo',
    ' * cálculo al registrar, así que registro y verificación no pueden discrepar.',
    ' *',
    ' * Sin token no hay secreto y el endpoint no procesa ninguna actualización',
    ' * (401): es público y gasta cuota de IA y de Manus.',
    ' */',
    'function webhookSecret(): string | null {',
    '  return webhookSecretFor(TELEGRAM_BOT_TOKEN);',
    '}',
  ),
);

cambiar(
  HANDLER,
  "scrub sin la variable eliminada",
  '  for (const secret of [SUPABASE_ANON_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET]) {',
  '  for (const secret of [SUPABASE_ANON_KEY, TELEGRAM_BOT_TOKEN]) {',
);

cambiar(
  HANDLER,
  "doc del registro",
  H(
    ' * Se registra con `secret_token` cuando el secreto está configurado; si aún no',
    ' * lo está, se registra la URL correcta sin secreto para que el bot siga vivo',
    ' * (el endpoint acepta entonces actualizaciones sin firmar con cuota por IP).',
  ),
  H(
    ' * Se registra con el `secret_token` derivado del token del bot: registro y',
    ' * verificación salen del mismo cálculo, así que no hay dos mitades que puedan',
    ' * discrepar ni una variable que alguien olvide poner.',
  ),
);

cambiar(
  HANDLER,
  "comentario del re-registro",
  H(
    '  // Con secreto se re-registra siempre (una vez por instancia): `getWebhookInfo`',
    '  // no dice con qué `secret_token` se dio de alta, así que la única forma de que',
    '  // un webhook antiguo, registrado sin firma, empiece a firmar tras definir la',
    '  // variable es volver a registrarlo.',
  ),
  H(
    '  // Se re-registra siempre (una vez por instancia): `getWebhookInfo` no dice con',
    '  // qué `secret_token` se dio de alta, así que la única forma de que un webhook',
    '  // viejo —registrado sin firma, o firmado con otro token— pase a firmar con el',
    '  // actual es volver a registrarlo.',
  ),
);

cambiar(
  HANDLER,
  "comentario de la verificación",
  H(
    '  // mirar el cuerpo. Si la variable no está en Vercel también se rechaza: un',
    '  // bot mudo es preferible a uno que gasta cuota a quien conozca la URL, y',
    '  // `getWebhookInfo` deja el fallo a la vista.',
  ),
  H(
    '  // mirar el cuerpo. Sin token del bot no hay secreto que derivar y también se',
    '  // rechaza: un bot mudo es preferible a uno que gasta cuota a quien conozca la',
    '  // URL, y `getWebhookInfo` deja el fallo a la vista.',
  ),
);

cambiar(
  HANDLER,
  "comentario del GET",
  '  // arriba), que es donde se ve `secretConfigured: false` y qué re-registrar.',
  '  // arriba), que es donde se ve `secretConfigured` y qué re-registrar.',
);

cambiar(
  HANDLER,
  "mensajes del 401",
  H(
    '  if (!expectedSecret) {',
    '    console.error(',
    '      "[telegram] rechazado: TELEGRAM_WEBHOOK_SECRET no está definido o no es válido (A-Za-z0-9_-). Defínelo en Vercel y redespliega.",',
    '    );',
    '    return res.status(401).send("Unauthorized");',
    '  }',
    '',
    '  if (!providedSecret || !safeEqual(providedSecret, expectedSecret)) {',
    '    console.error(',
    '      "[telegram] rechazado: falta x-telegram-bot-api-secret-token o no coincide con TELEGRAM_WEBHOOK_SECRET. Re-registra: node scripts/telegram-webhook.mjs --set",',
    '    );',
    '    return res.status(401).send("Unauthorized");',
    '  }',
  ),
  H(
    '  if (!expectedSecret) {',
    '    console.error(',
    '      "[telegram] rechazado: sin TELEGRAM_BOT_TOKEN no hay secreto que derivar. Define el token del bot en Vercel y redespliega.",',
    '    );',
    '    return res.status(401).send("Unauthorized");',
    '  }',
    '',
    '  if (!providedSecret || !safeEqual(providedSecret, expectedSecret)) {',
    '    console.error(',
    '      "[telegram] rechazado: falta x-telegram-bot-api-secret-token o no coincide con el secreto derivado del token. Re-registra: node scripts/telegram-webhook.mjs --set",',
    '    );',
    '    return res.status(401).send("Unauthorized");',
    '  }',
  ),
);

const FAILURE = "api/telegram-webhook.failure.test.ts";

cambiar(
  FAILURE,
  "firma derivada",
  'import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";',
  H(
    'import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";',
    'import { deriveWebhookSecret } from "./_shared/webhook-secret";',
    '',
    '/** La firma que manda Telegram con el token de prueba: el mismo cálculo que el handler. */',
    'const FIRMA = deriveWebhookSecret("123:token-de-prueba");',
  ),
);

cambiar(
  FAILURE,
  "fuera la variable del entorno de prueba",
  '  process.env.TELEGRAM_WEBHOOK_SECRET = "secreto-de-prueba";\n',
  '',
);

cambiar(
  FAILURE,
  "cabecera con la firma derivada",
  '    headers: { host: "localhost", "x-telegram-bot-api-secret-token": "secreto-de-prueba" },',
  '    headers: { host: "localhost", "x-telegram-bot-api-secret-token": FIRMA },',
);

cambiar(
  FAILURE,
  "la variable sale de ENV_KEYS",
  '  "TELEGRAM_BOT_TOKEN",\n  "TELEGRAM_WEBHOOK_SECRET",\n',
  '  "TELEGRAM_BOT_TOKEN",\n',
);

const RETRY = "tests/api/telegram-retry.test.ts";

cambiar(
  RETRY,
  "firma derivada",
  'import { afterEach, describe, expect, it, vi } from "vitest";',
  H(
    'import { afterEach, describe, expect, it, vi } from "vitest";',
    'import { deriveWebhookSecret } from "../../api/_shared/webhook-secret";',
    '',
    '/** La firma que manda Telegram con el token de prueba: el mismo cálculo que el handler. */',
    'const FIRMA = { "x-telegram-bot-api-secret-token": deriveWebhookSecret("test-token") };',
  ),
);

cambiar(
  RETRY,
  "fuera la variable del entorno de prueba",
  '  process.env.TELEGRAM_WEBHOOK_SECRET = "secreto-de-prueba";\n',
  '',
);

cambiar(
  RETRY,
  "cabecera con la firma derivada",
  '      headers: { "x-telegram-bot-api-secret-token": "secreto-de-prueba" },',
  '      headers: FIRMA,',
);

cambiar(
  "api/telegram-webhook.probe.test.ts",
  "la variable sale de ENV_KEYS",
  '  "TELEGRAM_BOT_TOKEN",\n  "TELEGRAM_WEBHOOK_SECRET",\n',
  '  "TELEGRAM_BOT_TOKEN",\n',
);

cambiar(
  "tests/api/telegram-webhook.test.ts",
  "prueba redundante del GET reemplazada por la de sin token",
  H(
    '  it("sin token el diagnóstico dice que no hay secreto", async () => {',
    '    stubNetwork();',
    '    const handler = await load({ TELEGRAM_BOT_TOKEN: "test-token", VERCEL_ENV: "production" });',
    '',
    '    // El GET exige token para hablar con Telegram; `secretConfigured` es true',
    '    // justo porque hay token. Sin él, el handler contesta 500 con el motivo.',
    '    const { status, body } = await invoke(handler, null, {}, "GET");',
    '',
    '    expect(status).toBe(200);',
    '    expect(JSON.parse(body).secretConfigured).toBe(true);',
    '  });',
  ),
  H(
    '  it("sin token el diagnóstico explica que falta el token, no hay secreto", async () => {',
    '    stubNetwork();',
    '    const handler = await load({});',
    '',
    '    const { status, body } = await invoke(handler, null, {}, "GET");',
    '',
    '    expect(status).toBe(500);',
    '    expect(JSON.parse(body).error).toContain("TELEGRAM_BOT_TOKEN");',
    '  });',
  ),
);

console.log("✔ cableado aplicado");
