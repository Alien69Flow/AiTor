# Capa operador Muse↔AiTor

`POST /api/operator` es la puerta de crecimiento entre Muse (orquestador) y
AiTor (producto): leads, propuestas de contenido, eventos de funnel y
auditoría. Es una ruta separada del MCP a propósito: las herramientas de
`api/mcp.ts` se ofrecen al modelo Gemini para usuarios pro/dao, y estas
acciones no deben poder invocarse desde un prompt de usuario.

## Qué hace y qué no

Hace:

- `health` — estado sin secretos (configurado o no, acciones disponibles).
- `leads.upsert` / `leads.list` — leads de inversor, partner, cliente o
  comunidad, con fuente/UTM, contacto mínimo y consentimiento.
- `proposals.create` / `proposals.list` / `proposals.transition` — propuestas
  de contenido con estado cerrado
  (`pending → approved/rejected/expired`, `approved → scheduled/expired`,
  `scheduled → published/expired`) y hash SHA-256 del contenido aprobado,
  calculado en servidor.
- `metrics.ingest` — eventos de funnel con metadata plana acotada.

No hace (todavía o nunca):

- No publica en redes ni gasta en anuncios. Publicar exige aprobación humana
  del texto exacto y lo ejecuta Muse con sus conectores Meta; en AiTor no
  viven tokens de Facebook/Instagram.
- No envía mensajes de Telegram. El webhook actual no procesa
  `callback_query`; los botones de aprobación son una segunda pieza.
- No cambia tiers, créditos ni pagos, y no acepta SQL libre.

## Autenticación

Cabecera `x-api-key` contra `MUSE_OPERATOR_KEY`:

- Clave revocable y de alcance mínimo, distinta de `OPERATOR_KEY`, de la
  service role de Supabase, del token del bot y de la clave de Gemini.
- Mínimo 32 caracteres; sin variable, con placeholder o demasiado corta, la
  ruta responde siempre el mismo `401` genérico (fail-closed).
- Comparación en tiempo constante, rate limit fail-closed (60/min) y
  `Cache-Control: no-store`. Sin CORS abierto: solo orígenes propios.
- Generarla sin pegarla en ningún chat, por ejemplo en local:
  `openssl rand -hex 32`. Guardarla solo en el gestor de secretos de Muse y
  en Vercel (Production). Rotarla = generar otra, actualizar ambos sitios y
  redeploy; la anterior deja de funcionar al desplegar.

## Variables al desplegar (solo nombres)

En Vercel (Production), proyecto de AiTor:

- `MUSE_OPERATOR_KEY` — la clave de arriba.
- `AUTH_SUPABASE_URL` — proyecto de identidad/base de datos (el de `profiles`),
  no el de Edge Functions.
- `SUPABASE_SERVICE_ROLE_KEY` — solo servidor; nunca en el bundle ni en
  variables con prefijo `VITE_`.
- Redis/Upstash ya existente para el rate limit fail-closed
  (`UPSTASH_REDIS_REST_URL`/`_TOKEN` o `KV_REST_API_URL`/`_TOKEN`).

Y aplicar la migración `supabase/migrations/20261211160000_operator_growth.sql`
en ese mismo proyecto de identidad/BD. Sin migración, las escrituras fallan
con error saneado; sin variables, `health` lo dice sin filtrar valores.

## Ejemplos (clave como placeholder)

```bash
curl -s https://aitor.alienflow.space/api/operator \
  -H 'content-type: application/json' \
  -H 'x-api-key: <MUSE_OPERATOR_KEY>' \
  -d '{"action":"health"}'

curl -s https://aitor.alienflow.space/api/operator \
  -H 'content-type: application/json' \
  -H 'x-api-key: <MUSE_OPERATOR_KEY>' \
  -d '{"action":"leads.upsert","data":{
        "kind":"investor","source":"instagram",
        "utm_campaign":"lanzamiento_dic2026",
        "contact_channel":"telegram","contact_value":"@ejemplo",
        "consent":true,"idempotency_key":"lead-2026-12-11-001"}}'

curl -s https://aitor.alienflow.space/api/operator \
  -H 'content-type: application/json' \
  -H 'x-api-key: <MUSE_OPERATOR_KEY>' \
  -d '{"action":"proposals.create","data":{
        "platform":"threads",
        "body":"Estoy construyendo AiTor en público. Pruébalo en Telegram.",
        "cta":"https://t.me/Alien69Bot",
        "idempotency_key":"proposal-2026-12-11-001"}}'
```

## Límites y reglas

- Cuerpo máximo 32 KiB, JSON objeto `{action, data}`, campos en lista blanca:
  un campo extra es `400`, no se ignora.
- `idempotency_key` obligatoria en leads y propuestas (opcional en eventos):
  reintentar devuelve la fila existente con `created:false`, sin duplicar ni
  modificar.
- Listas con `limit` 1–50 y filtros por enum; sin búsqueda libre.
- Transición inválida o concurrente: `409`. Propuesta inexistente: `404`.
- Errores con forma `{error, code, requestId}`, sin detalle interno.

## Privacidad, consentimiento y retención

- Sin `consent:true` no se guarda `contact_value` (validación API + check SQL).
- Contacto mínimo: un canal y un valor. Nada de documentos, wallets ni datos
  financieros en notas o metadata.
- `funnel_events.metadata` es plana y acotada a propósito: métricas, no
  personas. La métrica norte es conversaciones cualificadas, no vigilancia.
- `operator_audit_log` guarda actor/acción/entidad/resultado, nunca secretos,
  notas completas ni contactos.
- Retención: revisar periódicamente leads sin actividad y archivarlos o
  borrarlos; las propuestas expiradas se quedan como histórico del funnel.
- Las tablas tienen RLS sin políticas para `anon`/`authenticated`: con la
  clave pública del bundle no se lee nada de esto.

## Verificación

- Unitarios: `api/operator.test.ts` (auth, idempotencia, transiciones,
  validación) con store fake, sin red.
- Esquema/RLS: `supabase/tests/operator_growth_rls.sql` (pgTAP) contra una
  base local con la migración aplicada; no contra producción.
- Tras desplegar: `health` con clave debe dar `storeConfigured:true`, y una
  propuesta de prueba debe nacer `pending` y poder aprobarse sellando su hash.
