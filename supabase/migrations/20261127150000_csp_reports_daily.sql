-- Informes CSP agregados por dia, directiva y origenes.
--
-- El colector (#168) escribe una linea por informe en los Runtime Logs, y ese
-- log rota con el plan: cuando rota, la medicion de la politica se va con el.
-- Esta tabla guarda lo unico que hace falta para decidir que origenes sobran
-- antes de pasar de `Report-Only` a bloqueo: cuantas veces aparece cada par
-- (directiva, origen bloqueado, origen del documento) en cada dia, y entre que
-- dos instantes se vio.
--
-- Una fila por (dia, directiva, blocked_origen, document_origen). El agregador
-- suma `count` y ensancha `first_seen`/`last_seen` en cada pasada.
--
-- `blocked_origen` y `document_origen` son origenes, no URLs: el colector ya
-- recorta el documento, y el agregador recorta el bloqueado antes de llegar
-- aqui. Un valor que no es una URL (`inline`, `eval`, `data`) se guarda tal cual,
-- y `-` es el campo vacio que escribe el colector.

create table if not exists public.csp_reports_daily (
  dia             date        not null,
  directiva       text        not null,
  blocked_origen  text        not null,
  document_origen text        not null,
  count           bigint      not null,
  first_seen      timestamptz not null,
  last_seen       timestamptz not null,

  constraint csp_reports_daily_pkey
    primary key (dia, directiva, blocked_origen, document_origen),
  constraint csp_reports_daily_count_positivo check (count > 0),
  constraint csp_reports_daily_ventana check (last_seen >= first_seen),

  -- El dia sale de los dos extremos: una fila que empieza un dia y acaba en
  -- otro no es un agregado diario, y con este check no puede existir. Va en
  -- UTC porque el dia tambien se calcula en UTC en el agregador; si un dia se
  -- cambia de zona, `dia` deja de partir de `first_seen` y esto salta a la
  -- primera fila.
  constraint csp_reports_daily_mismo_dia check (
    (first_seen at time zone 'UTC')::date = dia
    and (last_seen at time zone 'UTC')::date = dia
  ),

  -- Los topes son los del colector: un campo mas largo no es un origen.
  constraint csp_reports_daily_campos check (
    char_length(directiva) between 1 and 512
    and char_length(blocked_origen) between 1 and 512
    and char_length(document_origen) between 1 and 512
  )
);

-- La pregunta que justifica la tabla: "este origen, que dias aparece". La clave
-- primaria ya resuelve el recorrido por dia.
create index if not exists csp_reports_daily_por_origen
  on public.csp_reports_daily (blocked_origen, dia desc);

-- Nadie entra sin service role: son origenes de terceros y origenes del propio
-- sitio, telemetria interna que no pinta nada en el bundle. No hay panel. La
-- clave anon viaja en el navegador, asi que ni leer.
alter table public.csp_reports_daily enable row level security;
revoke all on public.csp_reports_daily from anon, authenticated;
grant select, insert, update on public.csp_reports_daily to service_role;

-- La ventana que ya se agrego. Es lo que hace segura una segunda pasada: el
-- mismo rango no se vuelve a aplicar, y uno que se solape con otro ya agregado
-- se rechaza en vez de sumar dos veces las mismas lineas del log.
--
-- Se guarda el rango y no una huella del contenido porque lo que hay que
-- detectar es el solape: dos volcados distintos de la misma hora no se parecen
-- en nada, y una pasada con el indice de logs retrasado pisa la anterior sin
-- que el contenido coincida. El `exclude` lo resuelve la base en el mismo
-- insert, sin consultas previas ni coordinacion entre pasadas.
--
-- El rango es cerrado por los dos extremos: si una linea cae justo en el
-- instante donde acaba una ventana y empieza la siguiente, esta en las dos, y
-- eso es exactamente lo que hay que rechazar.
create table if not exists public.csp_reports_windows (
  desde       timestamptz not null,
  hasta       timestamptz not null,
  filas       integer     not null,
  agregada_en timestamptz not null default now(),

  constraint csp_reports_windows_rango check (hasta >= desde),
  constraint csp_reports_windows_no_solapa
    exclude using gist (tstzrange(desde, hasta, '[]') with &&)
);

alter table public.csp_reports_windows enable row level security;
revoke all on public.csp_reports_windows from anon, authenticated;
grant select, insert on public.csp_reports_windows to service_role;

-- Si alguien aplico la version sin ventana de una revision anterior de esta
-- rama, sigue ahi y sumaria sin ninguna guarda: se va.
drop function if exists public.record_csp_reports(jsonb);

-- Sumar un lote de filas en un solo viaje, en una sola sentencia, y solo una
-- vez por ventana.
--
-- Sin esta funcion, el agregador tendria que leer la fila y reescribir el
-- contador: dos pasadas a la vez se pisarian y el recuento perderia informes.
-- Aqui el INSERT ... ON CONFLICT suma en la misma sentencia, y `first_seen` se
-- queda con el menor y `last_seen` con el mayor, que es lo que hace que una
-- pasada atrasada no estropee la ventana ya guardada.
--
-- El lote entra por `jsonb_to_recordset` y se agrupa por la clave antes del
-- upsert. No es adorno: un INSERT ... ON CONFLICT no puede tocar la misma fila
-- dos veces en la misma sentencia (`ON CONFLICT DO UPDATE command cannot affect
-- row a second time`), asi que si el lote trae la clave repetida hay que
-- colapsarla aqui; el `group by` lo hace y de paso el `count` sale ya sumado.
-- Asi la funcion no depende de que quien llama venga con las claves unicas.
--
-- Y `p_desde`/`p_hasta` son la guarda contra el doble conteo: la misma ventana
-- devuelve 0 sin escribir, y una que se solape con otra ya agregada aborta con
-- 23P01. Reintentar una pasada es seguro; reagregar un periodo distinto que
-- pise lo ya contado, no.
create or replace function public.record_csp_reports(
  p_filas jsonb,
  p_desde timestamptz,
  p_hasta timestamptz
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total bigint;
begin
  if p_filas is null or jsonb_typeof(p_filas) <> 'array' then
    raise exception 'record_csp_reports espera un array jsonb'
      using errcode = '22023';
  end if;

  if jsonb_array_length(p_filas) > 20000 then
    raise exception 'record_csp_reports: % filas (maximo 20000): usa una ventana mas estrecha',
      jsonb_array_length(p_filas)
      using errcode = '22023';
  end if;

  if p_desde is null or p_hasta is null or p_hasta < p_desde then
    raise exception 'record_csp_reports: ventana invalida (% .. %)',
      coalesce(p_desde::text, 'null'), coalesce(p_hasta::text, 'null')
      using errcode = '22023';
  end if;

  -- La misma ventana, otra vez: no hay nada que sumar. Reintentar una pasada
  -- no puede inflar los contadores, y por eso esto va antes del insert.
  if exists (
    select 1
    from public.csp_reports_windows w
    where w.desde = p_desde
      and w.hasta = p_hasta
  ) then
    return 0;
  end if;

  -- Una ventana distinta que pise una ya agregada sumaria dos veces las mismas
  -- lineas. El `exclude` lo impide en el mismo insert; aqui se explica.
  begin
    insert into public.csp_reports_windows (desde, hasta, filas)
    values (p_desde, p_hasta, jsonb_array_length(p_filas));
  exception when exclusion_violation then
    raise exception
      'record_csp_reports: la ventana % .. % se solapa con una ya agregada; no se ha escrito nada',
      p_desde, p_hasta
      using errcode = '23P01';
  end;

  insert into public.csp_reports_daily as t
    (dia, directiva, blocked_origen, document_origen, count, first_seen, last_seen)
  select
    f.dia,
    f.directiva,
    f.blocked_origen,
    f.document_origen,
    sum(greatest(1, coalesce(f.count, 1)))::bigint,
    min(coalesce(f.first_seen, now())),
    max(coalesce(f.last_seen, now()))
  from jsonb_to_recordset(p_filas) as f(
    dia             date,
    directiva       text,
    blocked_origen  text,
    document_origen text,
    count           bigint,
    first_seen      timestamptz,
    last_seen       timestamptz
  )
  group by f.dia, f.directiva, f.blocked_origen, f.document_origen
  on conflict (dia, directiva, blocked_origen, document_origen) do update
    set count      = t.count + excluded.count,
        first_seen = least(t.first_seen, excluded.first_seen),
        last_seen  = greatest(t.last_seen, excluded.last_seen);

  get diagnostics v_total = row_count;
  return v_total::integer;
end;
$$;

-- Por defecto toda funcion es ejecutable por `public`: sin este revoke, la
-- clave anon podria inflar los contadores del log con filas inventadas.
revoke all on function public.record_csp_reports(jsonb, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.record_csp_reports(jsonb, timestamptz, timestamptz)
  to service_role;
