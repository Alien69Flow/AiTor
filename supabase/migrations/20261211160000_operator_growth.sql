-- operator_growth — capa operador Muse↔AiTor: leads, propuestas, funnel.
--
-- Proyecto destino: el de identidad/base de datos (el de `profiles` y
-- `user_credits`), NO el de Edge Functions. Aplicar en el otro proyecto deja
-- las tablas donde la ruta `/api/operator` no las encuentra.
--
-- Privacidad por diseño:
--  · Contacto mínimo y solo con consentimiento registrado; sin consentimiento
--    la fila es una señal, no un dato personal accionable (lo impone también
--    la validación de la API y el check de abajo).
--  · Retención: revisar y archivar/borrar leads sin actividad; la auditoría
--    no guarda notas ni contactos, solo actor/acción/entidad/resultado.
--  · RLS activado sin políticas para `anon`/`authenticated` y revokes
--    explícitos: la única puerta es la service role desde el servidor
--    (`/api/operator` con `MUSE_OPERATOR_KEY`). Muse nunca recibe esa clave.

create table if not exists public.operator_leads (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null
                  check (kind in ('investor', 'partner', 'customer', 'community')),
  status          text not null default 'new'
                  check (status in ('new', 'qualified', 'contacted',
                                    'in_conversation', 'won', 'lost', 'archived')),
  source          text not null check (char_length(source) between 1 and 80),
  utm_source      text check (utm_source is null or char_length(utm_source) <= 80),
  utm_medium      text check (utm_medium is null or char_length(utm_medium) <= 80),
  utm_campaign    text check (utm_campaign is null or char_length(utm_campaign) <= 120),
  utm_content     text check (utm_content is null or char_length(utm_content) <= 120),
  display_name    text check (display_name is null or char_length(display_name) <= 120),
  contact_channel text check (contact_channel is null
                              or contact_channel in ('telegram', 'email', 'web', 'other')),
  contact_value   text check (contact_value is null or char_length(contact_value) <= 200),
  consent         boolean not null default false,
  consent_at      timestamptz,
  notes           text check (notes is null or char_length(notes) <= 2000),
  idempotency_key text not null unique
                  check (char_length(idempotency_key) between 1 and 128),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  -- Sin consentimiento no hay contacto guardado, venga de donde venga la fila.
  check (contact_value is null or consent),
  check (contact_value is null or contact_channel is not null)
);

comment on table public.operator_leads is
  'Leads del funnel Meta→Telegram/AiTor. Contacto mínimo, solo con consentimiento; acceso solo service_role vía /api/operator. Revisar retención: archivar o borrar leads sin actividad.';

create table if not exists public.content_proposals (
  id              uuid primary key default gen_random_uuid(),
  platform        text not null
                  check (platform in ('instagram', 'facebook', 'threads', 'telegram',
                                      'x', 'linkedin', 'youtube', 'tiktok',
                                      'discord', 'other')),
  body            text not null check (char_length(body) between 1 and 4000),
  media_refs      text[] not null default '{}'
                  check (cardinality(media_refs) <= 10),
  cta             text check (cta is null or char_length(cta) <= 300),
  status          text not null default 'pending'
                  check (status in ('pending', 'approved', 'rejected',
                                    'scheduled', 'published', 'expired')),
  -- SHA-256 canónico de plataforma+texto+CTA+medios, calculado en servidor.
  -- Al aprobar se recalcula desde la fila: lo aprobado queda sellado.
  content_hash    text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  approved_at     timestamptz,
  expires_at      timestamptz,
  idempotency_key text not null unique
                  check (char_length(idempotency_key) between 1 and 128),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (approved_at is null or status in ('approved', 'scheduled', 'published', 'expired'))
);

comment on table public.content_proposals is
  'Propuestas de contenido con aprobación humana y hash del texto aprobado. Esta tabla no publica nada: publicar es un acto posterior, con aprobación exacta.';

create table if not exists public.funnel_events (
  id              uuid primary key default gen_random_uuid(),
  event           text not null
                  check (event ~ '^[a-z][a-z0-9_.-]{1,63}$'),
  source          text not null check (char_length(source) between 1 and 80),
  campaign        text check (campaign is null or char_length(campaign) <= 120),
  entity_type     text check (entity_type is null or char_length(entity_type) <= 40),
  entity_id       text check (entity_id is null or char_length(entity_id) <= 128),
  -- Metadata plana y acotada (lo impone la API): métricas, no notas ni
  -- contactos. Si un dato identifica a una persona, va en operator_leads
  -- con consentimiento, no aquí.
  metadata        jsonb not null default '{}'::jsonb
                  check (jsonb_typeof(metadata) = 'object'),
  idempotency_key text unique
                  check (idempotency_key is null
                         or char_length(idempotency_key) between 1 and 128),
  created_at      timestamptz not null default now()
);

comment on table public.funnel_events is
  'Eventos medibles del funnel (clics, inicios de bot, conversaciones cualificadas). Sin datos personales: la métrica norte es conversaciones, no vigilancia.';

create table if not exists public.operator_audit_log (
  id          uuid primary key default gen_random_uuid(),
  actor       text not null check (char_length(actor) between 1 and 80),
  action      text not null check (char_length(action) between 1 and 80),
  entity_type text not null check (char_length(entity_type) between 1 and 80),
  entity_id   text check (entity_id is null or char_length(entity_id) <= 128),
  result      text not null check (result in ('ok', 'conflict', 'error')),
  request_id  text not null check (char_length(request_id) between 1 and 128),
  created_at  timestamptz not null default now()
);

comment on table public.operator_audit_log is
  'Auditoría de escrituras del operador: actor, acción, entidad y resultado. Nunca secretos, notas completas ni datos de contacto.';

create index if not exists operator_leads_kind_status_idx
  on public.operator_leads (kind, status, created_at desc);
create index if not exists operator_leads_created_at_idx
  on public.operator_leads (created_at desc);
create index if not exists content_proposals_status_idx
  on public.content_proposals (status, created_at desc);
create index if not exists content_proposals_platform_idx
  on public.content_proposals (platform, created_at desc);
create index if not exists funnel_events_event_idx
  on public.funnel_events (event, created_at desc);
create index if not exists funnel_events_campaign_idx
  on public.funnel_events (campaign, created_at desc);
create index if not exists operator_audit_log_created_at_idx
  on public.operator_audit_log (created_at desc);
create index if not exists operator_audit_log_entity_idx
  on public.operator_audit_log (entity_type, entity_id);

-- updated_at honesto sin depender de que el cliente se acuerde.
create or replace function public.operator_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists operator_leads_touch on public.operator_leads;
create trigger operator_leads_touch
  before update on public.operator_leads
  for each row execute function public.operator_touch_updated_at();

drop trigger if exists content_proposals_touch on public.content_proposals;
create trigger content_proposals_touch
  before update on public.content_proposals
  for each row execute function public.operator_touch_updated_at();

-- RLS sin políticas: ningún cliente (anon/authenticated) lee ni escribe.
-- La service role no pasa por RLS; es la única vía, desde el servidor.
alter table public.operator_leads enable row level security;
alter table public.content_proposals enable row level security;
alter table public.funnel_events enable row level security;
alter table public.operator_audit_log enable row level security;

revoke all on table public.operator_leads from anon, authenticated;
revoke all on table public.content_proposals from anon, authenticated;
revoke all on table public.funnel_events from anon, authenticated;
revoke all on table public.operator_audit_log from anon, authenticated;

revoke execute on function public.operator_touch_updated_at() from public;
revoke execute on function public.operator_touch_updated_at() from anon, authenticated;
