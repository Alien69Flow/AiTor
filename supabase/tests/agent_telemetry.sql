-- pgTAP: el almacén de telemetría de ejecuciones (F1).
--
-- Cubre tres cosas que el runtime da por hechas: que las dos tablas existen
-- con las columnas que se escriben, que los totales del run salen de sus pasos
-- (no de una suma en memoria) y que los agregados por run, agente y
-- herramienta devuelven lo que se pregunta.
--
-- Se ejecuta como `postgres` (es lo que usa `supabase test db`), así que los
-- revokes de la migración no estorban: aquí se prueba la forma y la aritmética,
-- no la política RLS.

begin;

set local search_path = public, extensions;
create extension if not exists pgtap with schema extensions;

select plan(21);

-- 1-10: la forma de lo que se escribe.
select has_table('public', 'agent_runs', 'existe agent_runs');
select has_table('public', 'agent_steps', 'existe agent_steps');
select col_is_pk('public', 'agent_runs', 'run_id', 'run_id es la clave de agent_runs');
select col_is_pk('public', 'agent_steps', 'id', 'id es la clave de agent_steps');
select has_column('public', 'agent_steps', 'tool', 'agent_steps guarda la herramienta');
select has_column('public', 'agent_steps', 'tokens_in', 'agent_steps guarda tokens de entrada');
select has_column('public', 'agent_steps', 'tokens_out', 'agent_steps guarda tokens de salida');
select has_column('public', 'agent_steps', 'cost_usd', 'agent_steps guarda el coste');
select has_column('public', 'agent_steps', 'latency_ms', 'agent_steps guarda la latencia');
select has_column('public', 'agent_steps', 'ok', 'agent_steps guarda el resultado');

-- 11-13: la lectura agregada existe.
select has_function('public', 'agent_cost_by_run', array[]::text[], 'existe agent_cost_by_run');
select has_function('public', 'agent_cost_by_agent', array[]::text[], 'existe agent_cost_by_agent');
select has_function('public', 'agent_cost_by_tool', array[]::text[], 'existe agent_cost_by_tool');

-- Un run con dos pasos: uno correcto con modelo y otro fallido sin modelo.
insert into public.agent_runs (run_id, actor_id, agent, workflow, task, status)
values ('run-pgtap-1', 'actor-pgtap', 'executor', 'telemetria', 'probar la telemetría', 'running');

insert into public.agent_steps
  (run_id, step_id, agent, workflow, tool, model, tokens_in, tokens_out, cost_usd, latency_ms, ok, error)
values
  ('run-pgtap-1', 's1', 'executor', 'telemetria', 'http.fetch', null, 1000, 200, 0.30, 12, true, null),
  ('run-pgtap-1', 's2', 'executor', 'telemetria', 'rag.retrieve', 'gemini-2.5-flash', 500, 0, 0.05, 40, false, 'la fuente no responde');

update public.agent_runs set status = 'failed' where run_id = 'run-pgtap-1';

-- 14-17: el disparador deja los totales del run en los de sus pasos.
select is(
  (select step_count from public.agent_runs where run_id = 'run-pgtap-1'),
  2,
  'el run cuenta los dos pasos insertados'
);
select is(
  (select tokens_in from public.agent_runs where run_id = 'run-pgtap-1'),
  1500::bigint,
  'el run suma los tokens de entrada de sus pasos'
);
select is(
  (select tokens_out from public.agent_runs where run_id = 'run-pgtap-1'),
  200::bigint,
  'el run suma los tokens de salida de sus pasos'
);
select is(
  round((select cost_usd from public.agent_runs where run_id = 'run-pgtap-1'), 2),
  0.35::numeric,
  'el run suma el coste de sus pasos'
);

-- 18-20: los tres agregados que se piden.
select is(
  (select cost_usd from public.agent_cost_by_tool() where tool = 'http.fetch'),
  0.30::numeric,
  'por herramienta: http.fetch cuesta lo que su paso'
);
select is(
  (select errors from public.agent_cost_by_agent() where agent = 'executor'),
  1::bigint,
  'por agente: executor acumula un paso fallido'
);
select is(
  (select status from public.agent_cost_by_run() where run_id = 'run-pgtap-1'),
  'failed'::text,
  'por run: devuelve el estado con el que se cerró'
);

-- 21: un paso no se repite dentro del mismo run (la clave es run_id + step_id).
select throws_ok(
  $$
    insert into public.agent_steps
      (run_id, step_id, agent, workflow, tool, tokens_in, tokens_out, latency_ms, ok)
    values
      ('run-pgtap-1', 's1', 'executor', 'telemetria', 'http.fetch', 0, 0, 1, true)
  $$,
  '23505',
  'un paso no se puede repetir en el mismo run'
);

select * from finish();
rollback;
