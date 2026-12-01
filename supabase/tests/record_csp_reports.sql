-- pgTAP: record_csp_reports suma un lote con la clave repetida y devuelve el
-- numero de claves distintas.
--
-- La migracion es 20261127150000_csp_reports_daily.sql. Lo que fija este
-- fichero es el contrato de la funcion, no su forma:
--
-- - un lote con la clave repetida SUMA; sin el `group by` previo al upsert, el
--   `on conflict do update` tocaria dos veces la misma fila y abortaria con
--   21000 ("ON CONFLICT DO UPDATE command cannot affect row a second time");
-- - el entero devuelto cuenta claves distintas, no filas del array;
-- - `count` suma y `first_seen`/`last_seen` se ensanchan al reagregar;
-- - repetir una ventana devuelve 0 y no mueve un solo contador.
--
-- Se ejecuta como `postgres` (lo que usa `supabase test db`), que es dueno de la
-- funcion `security definer`, asi que el `revoke` del final de la migracion no
-- estorba aqui.
--
-- Las ventanas se pasan a mano y son disjuntas: la guarda de solape vive en
-- `csp_reports_windows`, no en la funcion.

begin;

set local search_path = public, extensions;
create extension if not exists pgtap with schema extensions;

select plan(13);

-- 1-3: lo que tiene que existir para que el resto signifique algo.
select has_table('public', 'csp_reports_daily', 'existe la tabla agregada');
select has_table('public', 'csp_reports_windows', 'existe la tabla de ventanas');
select has_function(
  'public', 'record_csp_reports',
  array['jsonb', 'timestamptz', 'timestamptz'],
  'existe record_csp_reports(jsonb, timestamptz, timestamptz)'
);

-- La fila que miran casi todas las aserciones, definida una sola vez. Es una
-- vista y no una tabla para que cada `is` lea el valor del momento.
create temp view v_fila as
select count, first_seen, last_seen
  from public.csp_reports_daily
 where dia = '2026-11-27'
   and directiva = 'img-src'
   and blocked_origen = 'https://cdn.example'
   and document_origen = 'https://aitor.alienflow.space';

-- 4-8: un lote de tres filas con la MISMA clave. Con el `group by` entra como
-- una sola fila con el count ya sumado; sin el, esta llamada abortaria con
-- 21000 y el lives_ok se pondria rojo. Va en `lives_ok` y no en `is` a
-- proposito: si el `group by` desaparece, el run tiene que seguir y contar el
-- resto, no morirse en la primera sentencia.
create temp table t_lote (devuelto integer);

select lives_ok(
  $$
  insert into t_lote (devuelto)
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
  (select devuelto from t_lote),
  1,
  'devuelve 1: en el lote hay una sola clave distinta'
);
select is(
  (select count from v_fila),
  12::bigint,
  'count = 3 + 4 + 5: el group by suma antes del upsert'
);
select is(
  (select first_seen from v_fila),
  '2026-11-27T09:02:00Z'::timestamptz,
  'first_seen es el menor de los tres'
);
select is(
  (select last_seen from v_fila),
  '2026-11-27T09:20:00Z'::timestamptz,
  'last_seen es el mayor de los tres'
);

-- 9-11: segunda ventana disjunta, con dos claves distintas —una de ellas la de
-- arriba, repetida tambien dentro del lote—. El entero devuelto es el de claves
-- distintas, no el de filas del array.
delete from t_lote;

insert into t_lote (devuelto)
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
  (select devuelto from t_lote),
  2,
  'devuelve 2: dos claves distintas, aunque el array traiga tres filas'
);
select is(
  (select count from v_fila),
  19::bigint,
  'la fila que ya existia se suma encima: 12 + 6 + 1'
);
select is(
  (select count from public.csp_reports_daily
    where dia = '2026-11-27' and directiva = 'script-src'
      and blocked_origen = 'https://otro.example'),
  2::bigint,
  'la clave nueva entra con su count'
);

-- 12-13: la misma ventana otra vez no escribe ni suma. Es la otra mitad del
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
  (select count from v_fila),
  19::bigint,
  'y el contador no se movio: sigue en 19'
);

select * from finish();
rollback;
