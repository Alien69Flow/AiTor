-- pgTAP: capa operador Muse↔AiTor (leads, propuestas, funnel, auditoría).
--
-- Se ejecuta como `postgres` (`supabase test db`), así que aquí se prueba el
-- esquema y los checks; el cierre RLS se verifica contra el catálogo
-- (rowsecurity activo, sin políticas y sin privilegios para anon/authenticated),
-- que es lo que impide leer estas tablas con la clave pública del bundle.

begin;

set local search_path = public, extensions;
create extension if not exists pgtap with schema extensions;

select plan(16);

-- 1-4: las cuatro tablas existen.
select ok(to_regclass('public.operator_leads') is not null, 'existe operator_leads');
select ok(to_regclass('public.content_proposals') is not null, 'existe content_proposals');
select ok(to_regclass('public.funnel_events') is not null, 'existe funnel_events');
select ok(to_regclass('public.operator_audit_log') is not null, 'existe operator_audit_log');

-- 5-8: RLS activo en las cuatro.
select ok(
  (select bool_and(relrowsecurity) from pg_class
    where oid in ('public.operator_leads'::regclass,
                  'public.content_proposals'::regclass,
                  'public.funnel_events'::regclass,
                  'public.operator_audit_log'::regclass)),
  'RLS activo en las cuatro tablas'
);
select is(
  (select count(*) from pg_policies
    where schemaname = 'public'
      and tablename in ('operator_leads', 'content_proposals',
                        'funnel_events', 'operator_audit_log')),
  0::bigint,
  'sin políticas para clientes: nadie lee con anon/authenticated'
);
select ok(
  not has_table_privilege('anon', 'public.operator_leads', 'select')
  and not has_table_privilege('authenticated', 'public.operator_leads', 'select')
  and not has_table_privilege('anon', 'public.content_proposals', 'insert')
  and not has_table_privilege('authenticated', 'public.funnel_events', 'select'),
  'sin privilegios de tabla para anon/authenticated'
);
select ok(
  has_table_privilege('service_role', 'public.operator_leads', 'select'),
  'la service role sí puede leer (única puerta, desde servidor)'
);

-- 9-11: idempotencia y consentimiento son checks de base, no solo de API.
insert into public.operator_leads
  (kind, source, contact_channel, contact_value, consent, idempotency_key)
values
  ('investor', 'instagram', 'telegram', '@ejemplo', true, 'lead-pgtap-1');

select is(
  (select count(*) from public.operator_leads where idempotency_key = 'lead-pgtap-1'),
  1::bigint,
  'lead con consentimiento se guarda'
);
select throws_ok(
  $$insert into public.operator_leads
      (kind, source, contact_channel, contact_value, consent, idempotency_key)
    values ('partner', 'threads', 'email', 'x@example.com', false, 'lead-pgtap-2')$$,
  '23514',
  null,
  'contacto sin consentimiento se rechaza en base'
);
select throws_ok(
  $$insert into public.operator_leads (kind, source, idempotency_key)
    values ('customer', 'web', 'lead-pgtap-1')$$,
  '23505',
  null,
  'idempotency_key duplicada se rechaza en base'
);

-- 12-14: propuestas con hash sellado y estados cerrados.
insert into public.content_proposals
  (platform, body, content_hash, idempotency_key)
values
  ('threads', 'Hola AiTor', repeat('a', 64), 'proposal-pgtap-1');

select is(
  (select status from public.content_proposals
    where idempotency_key = 'proposal-pgtap-1'),
  'pending',
  'la propuesta nace pending'
);
select throws_ok(
  $$insert into public.content_proposals
      (platform, body, content_hash, idempotency_key)
    values ('threads', 'Hola', 'no-es-un-hash', 'proposal-pgtap-2')$$,
  '23514',
  null,
  'content_hash debe ser SHA-256 hex'
);
select throws_ok(
  $$update public.content_proposals set status = 'inventado'
     where idempotency_key = 'proposal-pgtap-1'$$,
  '23514',
  null,
  'status fuera de la lista cerrada se rechaza'
);

-- 15-16: funnel y auditoría aceptan su forma mínima.
insert into public.funnel_events (event, source, campaign, idempotency_key)
values ('bot.start', 'instagram', 'lanzamiento_dic2026', 'event-pgtap-1');
insert into public.operator_audit_log
  (actor, action, entity_type, result, request_id)
values ('muse-operator', 'leads.upsert', 'operator_lead', 'ok', 'req-pgtap-1');

select is(
  (select count(*) from public.funnel_events where idempotency_key = 'event-pgtap-1'),
  1::bigint,
  'evento de funnel se guarda'
);
select is(
  (select count(*) from public.operator_audit_log where request_id = 'req-pgtap-1'),
  1::bigint,
  'auditoría se guarda sin datos personales'
);

select * from finish();
rollback;
