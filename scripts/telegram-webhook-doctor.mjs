#!/usr/bin/env node
/**
 * Diagnóstico del registro del webhook de Telegram.
 *
 * `api/telegram-webhook` es fail-closed: si `TELEGRAM_WEBHOOK_SECRET` no existe en
 * el despliegue, contesta 401 a todo lo que manda Telegram y el bot se queda mudo
 * sin que nadie se entere. Y `getWebhookInfo` no distingue los tres casos: dice
 * "Wrong response from the webhook: 401" igual si falta el secreto en Vercel, si
 * el valor es otro, o si el webhook se registró sin él. Este script nombra cuál
 * es, cruzando el GET público del propio endpoint (que publica
 * `secretConfigured` y `registration` sin exponer ningún valor) con lo que
 * Telegram tiene registrado.
 *
 * Sólo lee: no registra, no borra y no cambia variables. Los comandos que imprime
 * se ejecutan a mano y el valor del secreto nunca se imprime.
 *
 * Uso:
 *   node scripts/telegram-webhook-doctor.mjs
 *
 * Variables (por entorno o en .env / .env.local de la raíz del proyecto):
 *   TELEGRAM_BOT_TOKEN   (opcional; sin él no se confirma la identidad del bot)
 *   PUBLIC_URL           (opcional; por defecto https://aitor.alienflow.space)
 *
 * Códigos de salida: 0 todo en orden, 1 causa encontrada, 2 no se pudo diagnosticar.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function loadDotEnv(file) {
  const path = join(ROOT, file);
  if (!existsSync(path)) return;
  for (const raw of readFileSync(path, 'utf8').split('\n')) {
    const m = /^\s*(?:export\s+)?([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/.exec(raw);
    if (!m) continue;
    let value = m[2];
    if (/^".*"$/.test(value) || /^'.*'$/.test(value)) value = value.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

loadDotEnv('.env');
loadDotEnv('.env.local');

const PUBLIC_URL = (process.env.PUBLIC_URL || 'https://aitor.alienflow.space').replace(/\/+$/, '');
const ENDPOINT = `${PUBLIC_URL}/api/telegram-webhook`;
const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const SECRET = process.env.TELEGRAM_WEBHOOK_SECRET;

/** Enmascara cualquier aparición de un valor sensible dentro de un texto. */
const mask = (text) => {
  let out = String(text ?? '');
  for (const secret of [TOKEN, SECRET]) {
    if (secret && secret.length > 6) out = out.split(secret).join('****');
  }
  return out;
};

const line = (label, value) => console.log(`${label.padEnd(26, '.')} ${value}`);

async function readJson(url, init) {
  try {
    const res = await fetch(url, init);
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* respuesta que no es JSON */
    }
    return { status: res.status, data };
  } catch (err) {
    return { status: null, data: null, error: mask(err?.message || err) };
  }
}

function commands() {
  console.error('  1) Genera el valor (una sola vez) y guárdalo donde toque:');
  console.error(`       node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`);
  console.error('  2) Añádelo a Vercel en Production y redespliega para que la función lo vea:');
  console.error('       vercel env add TELEGRAM_WEBHOOK_SECRET production');
  console.error('       vercel --prod');
  console.error('     (o en el panel: Settings → Environment Variables → Production → Redeploy)');
  console.error('  3) Registra el webhook con ESE MISMO valor:');
  console.error('       TELEGRAM_WEBHOOK_SECRET=<valor> node scripts/telegram-webhook.mjs --set');
  console.error('  4) Repite este doctor: tiene que terminar en "sin problema".');
}

async function main() {
  console.log('══ Webhook de Telegram: diagnóstico ══');
  line('Endpoint', ENDPOINT);

  const { status, data, error } = await readJson(ENDPOINT);
  if (!data || typeof data !== 'object') {
    console.error(`\n✖ El endpoint no devolvió JSON (${status ?? error ?? 'sin respuesta'}).`);
    console.error('  Sin eso no se puede saber si falta el secreto. Revisa el despliegue antes de tocar Telegram.');
    process.exit(2);
  }

  const hook = data.webhook ?? {};
  line('Entorno', data.vercelEnv ?? '?');
  line('Secreto en Vercel', data.secretConfigured ? 'sí' : 'NO');
  line('Registro', data.registration ?? '?');
  line('URL registrada', hook.url || '(ninguna: el bot no recibe nada)');
  line('URL esperada', data.expectedUrl || ENDPOINT);
  line('Pendientes', hook.pendingUpdates ?? 0);
  if (hook.lastErrorAt) line('Último error', hook.lastErrorAt);
  if (hook.lastErrorMessage) line('Detalle', mask(hook.lastErrorMessage));

  if (TOKEN) {
    const me = await readJson(`https://api.telegram.org/bot${TOKEN}/getMe`);
    if (me.data?.ok) line('Bot', `@${me.data.result.username} (${me.data.result.id})`);
    else line('Bot', `sin confirmar (${me.status ?? (me.error ? mask(me.error) : 'sin red')})`);
  }

  const rejected = /401|unauthorized/i.test(hook.lastErrorMessage || '');

  if (data.secretConfigured === false) {
    console.error('\n✖ Causa: falta TELEGRAM_WEBHOOK_SECRET en el despliegue de producción.');
    console.error('  El endpoint es fail-closed: sin secreto contesta 401 a todo, y Telegram lo anota');
    console.error('  como "Wrong response from the webhook: 401". Re-registrar NO lo arregla por sí solo:');
    console.error('  el secreto tiene que existir en los dos lados y ser el mismo.\n');
    commands();
    console.error('\n  Las actualizaciones pendientes se entregan todas juntas cuando el registro funcione.');
    process.exit(1);
  }

  if (!hook.url) {
    console.error('\n✖ Causa: no hay webhook registrado, así que el bot no recibe nada.');
    console.error('  Regístralo con el mismo valor que ya tenga Vercel:\n');
    console.error('    node scripts/telegram-webhook.mjs --set');
    process.exit(1);
  }

  if (hook.matchesExpected === false) {
    console.error('\n✖ Causa: el webhook apunta a otra URL.');
    console.error('  Re-registra: node scripts/telegram-webhook.mjs --set');
    process.exit(1);
  }

  if (rejected) {
    console.error('\n✖ Causa: el secreto de Vercel y el del registro no coinciden.');
    console.error('  Vercel tiene TELEGRAM_WEBHOOK_SECRET, pero Telegram firma con otro valor (o con');
    console.error('  ninguno). Re-registra con el valor de Vercel, sin cambiarlo:\n');
    console.error('    TELEGRAM_WEBHOOK_SECRET=<el de Vercel> node scripts/telegram-webhook.mjs --set');
    process.exit(1);
  }

  console.log('\n✔ Sin problema visible: URL y secreto coinciden y no hay 401 registrado.');
  console.log('  Si el bot sigue callado, mira los logs de /api/telegram-webhook: el fallo estará dentro del handler.');
}

main();
