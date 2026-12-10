-- pgTAP: record_csp_reports suma un lote con la clave repetida y devuelve el
-- numero de claves distintas.
--
-- La migracion es 20261127150000_csp_reports_daily.sql (#186). La funcion hace
-- `insert ... select ... from jsonb_to_recordset(...) group by <clave> on
-- conflict do update`, y el `group by` no es adorno: un INSERT ... ON CONFLICT
-- no puede tocar la misma fila dos veces en la misma sentencia ("ON CONFLICT
-- DO UPDATE command cannot affect row a second time", SQLSTATE 21000). Con el
-- `group by`, un lote con la clave repetida se colapsa y suma; sin el, aborta.
-- Eso es lo que fija este fichero.
--
-- Se ejecuta como `postgres` (lo que usa `supabase test db`), que es dueno de
-- la funcion `security definer`, asi que el `revoke` del final de la migracion
-- no estorba aqui.
--
-- Las ventanas de la primera mitad son disjuntas a proposito. La guarda de
-- solape vive en `csp_reports_windows` (el `exclude using gist` del rango
-- cerrado) y se prueba al final: una ventana que pisa otra ya agregada aborta
-- con 23P01 sin escribir nada, y una disjunta entra y suma.

begin;

set local search_path = public, extensions;
create extension if not exists pgtap with schema extensions;

select plan(22);

-- 1-4: lo que tiene que existir para que el resto signifique algo.
select has_table('public', 'csp_reports_daily', 'existe la tabla agregada');
select has_table('public', 'csp_reports_windows', 'existe la tabla de ventanas');
select has_function(
  'public', 'record_csp_reports',
  array['jsonb', 'timestamptz', 'timestamptz'],
  'existe record_csp_reports(jsonb, timestamptz, timestamptz)'
);
select is(
  pg_get_function_result('public.record_csp_reports(jsonb, timestamptz, timestamptz)'::regprocedure),
  'integer',
  'devuelve un entero: filas tocadas, no un boolean'
);

-- 5-11: un lote de tres filas con la MISMA clave. Con el `group by` entra como
-- una sola fila con el count ya sumado; sin el, esta llamada abortaria con
-- 21000 y el lives_ok se pondria rojo.
create temp table t_lote1 (devuelto integer);

select lives_ok(
  $$
  insert into t_lote1 (devuelto)
  select public.record_csp_reports(
    '[
       {"dia": "2026-11-27", "directiva": "img-src", "blocked_origen": "https://cdn.example", "document_origen": "https://aitor.alienflow.space", "count": 3, "first_seen": "2026-11-27T09:05:00Z", "last_seen": "2026-11-27T09:10:00Z"},
       {"dia": "2026-11-27", "directiva": "img-src", "blocked_origen": "https://cdn.example", "document_origen": "https://aitor.alienflow.space", "count": 4, "first_seen": "2026-11-27T09:08:00Z", "last_seen": "2026-11-27T09:20:00Z"},
       {"dia": "2026-11-27", "directiva": "img-src", "blocked_origen": "https://cdn.example", "document_origen": "https://aitor.alienflow.space", "count": 5, "first_seen": "2026-11-27T09:02:00Z", "last_seen": "2026-11-27T09:15:00Z"}
     ]'::jsonb,
    '2026-11-27T09:00:00.000Z'::timestamptz,
    '2026-11-27T09:59:59.999Z'::timestamptz
  )
  $$,
  'un lote con la clave repetida suma, no aborta con violacion de cardinalidad'
);

select is(
  (select t.devuelto from t_lote1 t),
  1,
  'devuelve 1: en el lote hay una sola clave distinta'
);
select is(
  (select count(*)::int from public.csp_reports_daily d
    where d.dia = '2026-11-27' and d.directiva = 'img-src'
      and d.blocked_origen = 'https://cdn.example'
      and d.document_origen = 'https://aitor.alienflow.space'),
  1,
  'una sola fila para las tres entradas con la misma clave'
);
select is(
  (select d.count from public.csp_reports_daily d
    where d.dia = '2026-11-27' and d.directiva = 'img-src'
      and d.blocked_origen = 'https://cdn.example'
      and d.document_origen = 'https://aitor.alienflow.space'),
  12::bigint,
  'count = 3 + 4 + 5: el group by suma antes del upsert'
);
select is(
  (select d.first_seen from public.csp_reports_daily d
    where d.dia = '2026-11-27' and d.blocked_origen = 'https://cdn.example'
      and d.directiva = 'img-src'),
  '2026-11-27T09:02:00Z'::timestamptz,
  'first_seen es el menor de los tres'
);
select is(
  (select d.last_seen from public.csp_reports_daily d
    where d.dia = '2026-11-27' and d.blocked_origen = 'https://cdn.example'
      and d.directiva = 'img-src'),
  '2026-11-27T09:20:00Z'::timestamptz,
  'last_seen es el mayor de los tres'
);
select is(
  (select w.filas from public.csp_reports_windows w
    where w.desde = '2026-11-27T09:00:00Z'::timestamptz
      and w.hasta = '2026-11-27T09:59:59.999Z'::timestamptz),
  3,
  'la ventana se registra con las 3 filas del lote, no con 1'
);

-- 12-14: segunda ventana disjunta, con dos claves distintas —una de ellas la
-- de arriba, repetida tambien dentro del lote—. El entero devuelto es el de
-- claves distintas, no el de filas del array.
create temp table t_lote2 (devuelto integer);

insert into t_lote2 (devuelto)
select public.record_csp_reports(
  '[
     {"dia": "2026-11-27", "directiva": "img-src", "blocked_origen": "https://cdn.example", "document_origen": "https://aitor.alienflow.space", "count": 6, "first_seen": "2026-11-27T10:05:00Z", "last_seen": "2026-11-27T10:10:00Z"},
     {"dia": "2026-11-27", "directiva": "img-src", "blocked_origen": "https://cdn.example", "document_origen": "https://aitor.alienflow.space", "count": 1, "first_seen": "2026-11-27T10:06:00Z", "last_seen": "2026-11-27T10:12:00Z"},
     {"dia": "2026-11-27", "directiva": "script-src", "blocked_origen": "https://otro.example", "document_origen": "https://aitor.alienflow.space", "count": 2, "first_seen": "2026-11-27T10:20:00Z", "last_seen": "2026-11-27T10:25:00Z"}
   ]'::jsonb,
  '2026-11-27T10:00:00.000Z'::timestamptz,
  '2026-11-27T10:59:59.999Z'::timestamptz
);

select is(
  (select t.devuelto from t_lote2 t),
  2,
  'devuelve 2: dos claves distintas, aunque el array traiga tres filas'
);
select is(
  (select d.count from public.csp_reports_daily d
    where d.dia = '2026-11-27' and d.directiva = 'img-src'
      and d.blocked_origen = 'https://cdn.example'
      and d.document_origen = 'https://aitor.alienflow.space'),
  19::bigint,
  'la fila que ya existia se suma encima: 12 + 6 + 1'
);
select is(
  (select d.count from public.csp_reports_daily d
    where d.dia = '2026-11-27' and d.directiva = 'script-src'
      and d.blocked_origen = 'https://otro.example'),
  2::bigint,
  'la clave nueva entra con su count'
);

-- 15-16: la misma ventana otra vez no escribe ni suma. Es la otra mitad del
-- contrato del entero: para una ventana ya agregada devuelve 0, no las claves.
select is(
  public.record_csp_reports(
    '[{"dia": "2026-11-27", "directiva": "img-src", "blocked_origen": "https://cdn.example", "document_origen": "https://aitor.alienflow.space", "count": 6, "first_seen": "2026-11-27T10:05:00Z", "last_seen": "2026-11-27T10:10:00Z"}]'::jsonb,
    '2026-11-27T10:00:00.000Z'::timestamptz,
    '2026-11-27T10:59:59.999Z'::timestamptz
  ),
  0,
  'repetir la ventana devuelve 0: es idempotente'
);
select is(
  (select d.count from public.csp_reports_daily d
    where d.dia = '2026-11-27' and d.directiva = 'img-src'
      and d.blocked_origen = 'https://cdn.example'
      and d.document_origen = 'https://aitor.alienflow.space'),
  19::bigint,
  'y el contador no se movio: sigue en 19'
);

-- 17-19: la primera mitad de la guarda de solape. Una ventana distinta que pisa
-- otra ya agregada aborta con 23P01 en el `insert` de csp_reports_windows (el
-- `exclude using gist` del rango cerrado), y no deja nada escrito: ni las filas
-- del lote ni la ventana. El lote trae una clave nueva a proposito, para que
-- "no escribe nada" sea observable.
select throws_ok(
  $$
  select public.record_csp_reports(
    '[{"dia": "2026-11-27", "directiva": "img-src", "blocked_origen": "https://solape.example", "document_origen": "https://aitor.alienflow.space", "count": 9, "first_seen": "2026-11-27T09:35:00Z", "last_seen": "2026-11-27T09:40:00Z"}]'::jsonb,
    '2026-11-27T09:30:00.000Z'::timestamptz,
    '2026-11-27T09:45:00.000Z'::timestamptz
  )
  $$,
  '23P01',
  null,
  'una ventana que se solapa con una ya agregada aborta con 23P01'
);

select is(
  (select count(*)::int from public.csp_reports_daily),
  2,
  'el solape no escribe ni una fila, aunque el lote traiga datos'
);
select is(
  (select count(*)::int from public.csp_reports_windows),
  2,
  'ni registra la ventana que aborta'
);

-- 20-22: la otra mitad. Una ventana que no pisa ninguna entra: devuelve sus
-- claves, suma sobre la fila que ya existia y se registra. Es lo que distingue
-- "rechaza el solape" de "rechaza cualquier segunda pasada".
select is(
  public.record_csp_reports(
    '[
       {"dia": "2026-11-27", "directiva": "img-src", "blocked_origen": "https://cdn.example", "document_origen": "https://aitor.alienflow.space", "count": 9, "first_seen": "2026-11-27T11:05:00Z", "last_seen": "2026-11-27T11:10:00Z"},
       {"dia": "2026-11-27", "directiva": "frame-src", "blocked_origen": "https://tercero.example", "document_origen": "https://aitor.alienflow.space", "count": 4, "first_seen": "2026-11-27T11:11:00Z", "last_seen": "2026-11-27T11:12:00Z"}
     ]'::jsonb,
    '2026-11-27T11:00:00.000Z'::timestamptz,
    '2026-11-27T11:59:59.999Z'::timestamptz
  ),
  2,
  'una ventana disjunta entra: devuelve sus 2 claves'
);
select is(
  (select d.count from public.csp_reports_daily d
    where d.dia = '2026-11-27' and d.directiva = 'img-src'
      and d.blocked_origen = 'https://cdn.example'
      and d.document_origen = 'https://aitor.alienflow.space'),
  28::bigint,
  'y suma sobre lo que ya habia: 19 + 9'
);
select is(
  (select w.filas from public.csp_reports_windows w
    where w.desde = '2026-11-27T11:00:00Z'::timestamptz
      and w.hasta = '2026-11-27T11:59:59.999Z'::timestamptz),
  2,
  'la ventana disjunta queda registrada con sus 2 filas'
);

select * from finish();
rollback;
