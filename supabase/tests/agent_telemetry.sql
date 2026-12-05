-- pgTAP: el almacén de telemetría de ejecuciones (F1).
--
-- Cubre las tres cosas que el runtime da por hechas: que las dos tablas
-- existen con las columnas que se escriben, que los totales del run salen de
-- sus pasos (no de una suma en memoria) y que los agregados por run, agente y
-- herramienta devuelven lo que se pregunta.
--
-- Las comprobaciones van contra el catálogo y contra los datos en vez de con
-- los helpers de forma de pgTAP: lo que importa aquí es que la migración
-- produzca un almacén usable, no cómo se llama cada columna en pgTAP.
--
-- Se ejecuta como `postgres` (es lo que usa `supabase test db`), así que los
-- revokes de la migración no estorban: aquí se prueba la aritmética, no la
-- política RLS.

begin;

set local search_path = public, extensions;
create extension if not exists pgtap with schema extensions;

select plan(14);

-- 1-2: las dos tablas existen.
select ok(to_regclass('public.agent_runs') is not null, 'existe agent_runs');
select ok(to_regclass('public.agent_steps') is not null, 'existe agent_steps');

-- 3-6: las columnas que escribe el runtime.
select ok(
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'agent_steps' and column_name = 'tool'),
  'agent_steps guarda la herramienta'
);
select ok(
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'agent_steps' and column_name = 'tokens_in'),
  'agent_steps guarda los tokens de entrada'
);
select ok(
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'agent_steps' and column_name = 'cost_usd'),
  'agent_steps guarda el coste'
);
select ok(
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'agent_steps' and column_name = 'latency_ms'),
  'agent_steps guarda la latencia'
);

-- 7-9: la lectura agregada existe.
select ok(to_regprocedure('public.agent_cost_by_run()') is not null, 'existe agent_cost_by_run');
select ok(to_regprocedure('public.agent_cost_by_agent()') is not null, 'existe agent_cost_by_agent');
select ok(to_regprocedure('public.agent_cost_by_tool()') is not null, 'existe agent_cost_by_tool');

-- Un run con dos pasos: uno correcto con modelo y otro fallido sin modelo.
insert into public.agent_runs (run_id, actor_id, agent, workflow, task, status)
values ('run-pgtap-1', 'actor-pgtap', 'executor', 'telemetria', 'probar la telemetría', 'running');

insert into public.agent_steps
  (run_id, step_id, agent, workflow, tool, model, tokens_in, tokens_out, cost_usd, latency_ms, ok, error)
values
  ('run-pgtap-1', 's1', 'executor', 'telemetria', 'http.fetch', null, 1000, 200, 0.30, 12, true, null),
  ('run-pgtap-1', 's2', 'executor', 'telemetria', 'rag.retrieve', 'gemini-2.5-flash', 500, 0, 0.05, 40, false, 'la fuente no responde');

update public.agent_runs set status = 'failed' where run_id = 'run-pgtap-1';

-- 10-11: el disparador deja los totales del run en los de sus pasos.
select is(
  (select step_count from public.agent_runs where run_id = 'run-pgtap-1'),
  2,
  'el run cuenta los dos pasos insertados'
);
select is(
  (select cost_usd from public.agent_runs where run_id = 'run-pgtap-1'),
  0.35::numeric,
  'el run suma el coste de sus pasos'
);

-- 12: el paso fallido queda con su motivo, no con un cero amable.
select ok(
  (select not ok from public.agent_steps where run_id = 'run-pgtap-1' and step_id = 's2')
  and (select error from public.agent_steps where run_id = 'run-pgtap-1' and step_id = 's2') = 'la fuente no responde',
  'el paso fallido se guarda con su motivo'
);

-- 13-14: los agregados que se piden.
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

select * from finish();
rollback;
