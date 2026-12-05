-- agent_telemetry — F1 del plan de automejora: qué cuesta de verdad una
-- conversación y qué cuesta un ciclo.
--
-- Dos tablas, una por ejecución (`agent_runs`) y otra por paso ejecutado
-- (`agent_steps`), con los totales del run recalculados por un disparador a
-- partir de los pasos. Así los agregados no dependen de que un proceso se
-- acuerde de acumular nada en memoria: si el proceso muere, la cuenta sigue
-- cuadrando.
--
-- Escribe y lee la clave de servicio. Sin políticas RLS no hay forma de que un
-- usuario lea la telemetría, ni de que se invente su propio consumo.

create table if not exists public.agent_runs (
  run_id      text primary key,
  actor_id    text not null,
  agent       text not null,
  workflow    text not null,
  task        text not null,
  status      text not null default 'running'
              check (status in ('running', 'completed', 'failed', 'waiting_approval', 'cancelled')),
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  step_count  integer not null default 0 check (step_count >= 0),
  tokens_in   bigint not null default 0 check (tokens_in >= 0),
  tokens_out  bigint not null default 0 check (tokens_out >= 0),
  cost_usd    numeric(12, 6) not null default 0 check (cost_usd >= 0),
  error       text
);

comment on table public.agent_runs is
  'Una fila por ejecución de agente: identidad, workflow, estado y totales recalculados desde agent_steps.';

create table if not exists public.agent_steps (
  id         bigserial primary key,
  run_id     text not null references public.agent_runs (run_id) on delete cascade,
  step_id    text not null,
  agent      text not null,
  workflow   text not null,
  tool       text not null,
  -- Modelo que alimentó el paso; nulo cuando la herramienta no llama a ninguno.
  model      text,
  tokens_in  bigint not null default 0 check (tokens_in >= 0),
  tokens_out bigint not null default 0 check (tokens_out >= 0),
  -- Nulo = coste desconocido (modelo sin tarifa). No es lo mismo que cero.
  cost_usd   numeric(12, 6) check (cost_usd is null or cost_usd >= 0),
  latency_ms integer not null check (latency_ms >= 0),
  ok         boolean not null,
  error      text,
  created_at timestamptz not null default now(),
  unique (run_id, step_id)
);

comment on table public.agent_steps is
  'Una fila por paso/herramienta ejecutado dentro de un run, con tokens, coste, latencia y resultado.';

create index if not exists agent_steps_run_id_idx on public.agent_steps (run_id);
create index if not exists agent_steps_agent_idx on public.agent_steps (agent);
create index if not exists agent_steps_tool_idx on public.agent_steps (tool);
create index if not exists agent_runs_started_at_idx on public.agent_runs (started_at desc);

-- Los totales del run salen de sus pasos, no de una suma que alguien recuerde
-- hacer. Un paso insertado sin pasar por el runtime también cuenta.
create or replace function public.agent_steps_rollup()
returns trigger
language plpgsql
as $$
begin
  update public.agent_runs r
     set step_count = r.step_count + 1,
         tokens_in  = r.tokens_in + coalesce(new.tokens_in, 0),
         tokens_out = r.tokens_out + coalesce(new.tokens_out, 0),
         cost_usd   = r.cost_usd + coalesce(new.cost_usd, 0)
   where r.run_id = new.run_id;
  return new;
end;
$$;

drop trigger if exists agent_steps_rollup on public.agent_steps;
create trigger agent_steps_rollup
  after insert on public.agent_steps
  for each row execute function public.agent_steps_rollup();

-- Lectura agregada. Devuelven lo que se pregunta: por run, por agente y por
-- herramienta. Son de invocador (no `security definer`) a propósito: quien
-- consulte necesita ver las tablas, y eso solo lo tiene la clave de servicio.
create or replace function public.agent_cost_by_run()
returns table (
  run_id     text,
  agent      text,
  workflow   text,
  status     text,
  steps      integer,
  tokens_in  bigint,
  tokens_out bigint,
  cost_usd   numeric
)
language sql
stable
as $$
  select r.run_id, r.agent, r.workflow, r.status, r.step_count, r.tokens_in, r.tokens_out, r.cost_usd
    from public.agent_runs r
   order by r.started_at desc;
$$;

create or replace function public.agent_cost_by_agent()
returns table (
  agent      text,
  runs       bigint,
  steps      bigint,
  tokens_in  bigint,
  tokens_out bigint,
  cost_usd   numeric,
  errors     bigint
)
language sql
stable
as $$
  select s.agent,
         count(distinct s.run_id),
         count(*),
         coalesce(sum(s.tokens_in), 0),
         coalesce(sum(s.tokens_out), 0),
         coalesce(sum(s.cost_usd), 0),
         count(*) filter (where not s.ok)
    from public.agent_steps s
   group by s.agent
   order by coalesce(sum(s.cost_usd), 0) desc, s.agent;
$$;

create or replace function public.agent_cost_by_tool()
returns table (
  tool       text,
  steps      bigint,
  tokens_in  bigint,
  tokens_out bigint,
  cost_usd   numeric,
  errors     bigint
)
language sql
stable
as $$
  select s.tool,
         count(*),
         coalesce(sum(s.tokens_in), 0),
         coalesce(sum(s.tokens_out), 0),
         coalesce(sum(s.cost_usd), 0),
         count(*) filter (where not s.ok)
    from public.agent_steps s
   group by s.tool
   order by coalesce(sum(s.cost_usd), 0) desc, s.tool;
$$;

alter table public.agent_runs enable row level security;
alter table public.agent_steps enable row level security;

-- Sin políticas: nadie autenticado lee ni escribe estas tablas. La clave de
-- servicio no pasa por RLS, que es justo lo que se quiere aquí.
revoke all on table public.agent_runs from anon, authenticated;
revoke all on table public.agent_steps from anon, authenticated;
revoke all on sequence public.agent_steps_id_seq from anon, authenticated;

-- Las funciones nacen ejecutables por PUBLIC; se cierra y se deja solo al
-- servicio, para que no haya un atajo a la telemetría por RPC.
revoke execute on function public.agent_cost_by_run() from public;
revoke execute on function public.agent_cost_by_agent() from public;
revoke execute on function public.agent_cost_by_tool() from public;
revoke execute on function public.agent_cost_by_run() from anon, authenticated;
revoke execute on function public.agent_cost_by_agent() from anon, authenticated;
revoke execute on function public.agent_cost_by_tool() from anon, authenticated;
grant execute on function public.agent_cost_by_run() to service_role;
grant execute on function public.agent_cost_by_agent() to service_role;
grant execute on function public.agent_cost_by_tool() to service_role;
