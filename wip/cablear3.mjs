/**
 * Parche temporal, tercera parte: la firma es un string, no un mapa.
 *
 * En `telegram-knowledge` y `telegram-thread` la cabecera va dentro de un objeto
 * de cabeceras, así que `FIRMA` tiene que ser el hex suelto. En `telegram-alerts`
 * sí es el mapa entero (`headers: FIRMA`), y ahí se queda.
 */
import { readFileSync, writeFileSync } from "node:fs";

const MAPA = 'const FIRMA = { "x-telegram-bot-api-secret-token": deriveWebhookSecret("123:token-de-prueba") };';
const SUELTA = 'const FIRMA = deriveWebhookSecret("123:token-de-prueba");';

for (const ruta of ["api/telegram-knowledge.test.ts", "api/telegram-thread.test.ts"]) {
  const src = readFileSync(ruta, "utf8");
  const veces = src.split(MAPA).length - 1;
  if (veces !== 1) {
    console.error(`✖ ${ruta}: esperaba 1 declaración del mapa y hay ${veces}`);
    process.exit(1);
  }
  writeFileSync(ruta, src.split(MAPA).join(SUELTA));
  console.log(`✔ ${ruta} · FIRMA como string`);
}
