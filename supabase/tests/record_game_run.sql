-- pgTAP: el ciclo de vida del nonce de partida y la unica puerta de
-- escritura de la liga, en un solo fichero.
--
-- Reune lo que ya tenia `main` y lo que anade esta rama, sin pisar ninguna de
-- las dos mitades:
--
--   · 1-12, de `main`: `start_game_run` y `consume_game_run` tal como los deja
--     20261112150000_game_league_anticheat. Hay nonce, es de un solo uso, no
--     cruza de juego ni de jugador, y caduca. Corre como `postgres`: desde
--     20261113120000 `consume_game_run` ya no esta concedida al cliente, pero
--     la funcion sigue existiendo y es la que usan las funciones del dueno.
--   · 13-30, de la rama: el contrato del cliente con
--     20261113120000_game_league_record_run y
--     20261113130000_league_score_baremo_unico. Privilegios cerrados, insert
--     directo 42501, recorte de marca, el baremo una sola vez y usado por el
--     trigger y la RPC, topes diarios exactos y la garantia transaccional: un
--     rechazo no quema el nonce.
--
-- Antes eran dos suites —`record_game_run.sql` en `main`,
-- `record_game_run_rpc.sql` en la rama— y quedarse con una sola perdia la otra
-- mitad: `main` no probaba la puerta cerrada y la rama habia borrado el consumo
-- directo. Van las dos mitades, con su recuento entero.
--
-- Se ejecuta como `postgres` (es lo que usa `supabase test db`) y la sesion se
-- simula con `request.jwt.claims`, de donde `auth.uid()` saca el `sub`. En la
-- segunda mitad los ayudantes cambian de rol a `authenticated` porque ahi lo que
-- se prueba es el contrato del cliente: emitir si, escribir y gastar no.
--
-- Ejecutar en local (necesita Docker):
--   supabase start
--   supabase test db supabase/tests/record_game_run.sql
--
-- Todo va en una transaccion que acaba en `rollback`.

begin;

set local search_path = public, extensions;
create extension if not exists pgtap with schema extensions;

select plan(30);

-- ---------------------------------------------------------------------------
-- Seis cuentas: dos para el ciclo de vida de `main` y cuatro para lo de la rama
-- —una juega y reintenta, otra hace de otro jugador, otra llena el tope de 60
-- partidas y otra el de 100 000 puntos—. Los topes se cuentan por jugador y dia
-- UTC, asi que no deben contaminarse entre pruebas. Van con las mismas columnas
-- que el resto de suites: `auth.users` exige `instance_id`, `aud` y `role`.
-- ---------------------------------------------------------------------------
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data
)
values
  (
    '11111111-1111-1111-1111-111111111111',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'pgtap-run-a@example.test', '',
    now(), now(), now(),
    '{"provider":"email","providers":["email"]}', '{}'
  ),
  (
    '22222222-2222-2222-2222-222222222222',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'pgtap-run-b@example.test', '',
    now(), now(), now(),
    '{"provider":"email","providers":["email"]}', '{}'
  ),
  (
    '11111111-1111-4111-8111-111111111111',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'pgtap-run-1@example.test', '',
    now(), now(), now(),
    '{"provider":"email","providers":["email"]}', '{}'
  ),
  (
    '22222222-2222-4222-8222-222222222222',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'pgtap-run-2@example.test', '',
    now(), now(), now(),
    '{"provider":"email","providers":["email"]}', '{}'
  ),
  (
    '44444444-4444-4444-8444-444444444444',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'pgtap-run-3@example.test', '',
    now(), now(), now(),
    '{"provider":"email","providers":["email"]}', '{}'
  ),
  (
    '55555555-5555-4555-8555-555555555555',
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated', 'pgtap-run-4@example.test', '',
    now(), now(), now(),
    '{"provider":"email","providers":["email"]}', '{}'
  )
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 1-12: `main`. El ciclo de vida del nonce con `start_game_run` y
-- `consume_game_run`, tal cual estaba: no se reescribe, se le anade el de la
-- rama detras.
-- ---------------------------------------------------------------------------

-- 1-4: la forma de lo que se va a probar.
select has_table('public', 'game_runs', 'existe game_runs');
select col_is_pk('public', 'game_runs', 'nonce', 'el nonce es la clave de la tabla');
select has_function('public', 'start_game_run', array['text'], 'existe start_game_run');
select has_function('public', 'consume_game_run', array['uuid', 'text'], 'existe consume_game_run');

-- 5: quien puede emitir y gastar. El helper de pgTAP con descripcion no existe
-- en la version que trae la imagen (el run lo dijo), asi que se usa el de
-- PostgreSQL y la descripcion va en `ok()`.
select ok(
  has_function_privilege(
    'authenticated', 'public.start_game_run(text)'::regprocedure, 'execute'
  ),
  'authenticated puede emitir nonces'
);

-- 6-7: emitir devuelve exactamente una fila, fechada hoy en UTC.
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

create temp table t_run as
  select * from public.start_game_run('impulse');

select is(
  (select count(*)::int from t_run), 1,
  'start_game_run devuelve una fila'
);
select is(
  (select day from t_run),
  (now() at time zone 'utc')::date,
  'el nonce queda fechado hoy en UTC'
);

-- 8-9: un solo uso. El segundo intento choca con `used_at is null`.
select is(
  public.consume_game_run((select nonce from t_run), 'impulse'),
  true,
  'el primer consumo se lleva el nonce'
);
select is(
  public.consume_game_run((select nonce from t_run), 'impulse'),
  false,
  'el segundo consumo con el mismo nonce no'
);

-- 10: un nonce de un juego no autoriza otro.
create temp table t_run2 as
  select * from public.start_game_run('memory');

select is(
  public.consume_game_run((select nonce from t_run2), 'reactor'),
  false,
  'un nonce emitido para memory no vale para reactor'
);

-- 11: ni sirve a otro jugador.
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';

select is(
  public.consume_game_run((select nonce from t_run2), 'memory'),
  false,
  'el nonce de un jugador no le sirve a otro'
);

-- 12: caducado no autoriza nada.
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

insert into public.game_runs (nonce, user_id, game, expires_at)
values (
  '33333333-3333-3333-3333-333333333333',
  '11111111-1111-1111-1111-111111111111',
  'reactor',
  now() - interval '1 minute'
);

select is(
  public.consume_game_run('33333333-3333-3333-3333-333333333333', 'reactor'),
  false,
  'un nonce caducado no se consume'
);

-- ---------------------------------------------------------------------------
-- 13-30: la rama. Ayudantes, privilegios, recorte, topes y la garantia
-- transaccional de la RPC.
--
-- La RPC lee `auth.uid()`, asi que hay que ponerse en `authenticated` con las
-- claims del jugador, igual que haria PostgREST.
--
-- Van SIN `security definer` a proposito: `SET ROLE` no se puede ejecutar
-- dentro de una funcion de ese tipo. Como el fichero corre como `postgres`
-- (superusuario), una funcion normal puede cambiar de rol y volver.
--
-- Las claims se ponen con `set_config` y no con `SET`: `SET` solo acepta
-- literales y `json_build_object(...)` ahi es un error de sintaxis.
-- ---------------------------------------------------------------------------

-- Emite un nonce como lo haria el navegador: llama a `start_game_run`.
create or replace function
public.pgtap_start_as(p_user uuid, p_game text)
returns uuid
language plpgsql
as $fn$
declare
  v_nonce uuid;
begin
  set local role authenticated;
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text,
    true
  );

  select s.nonce into v_nonce from public.start_game_run(p_game) s;

  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_nonce;
end;
$fn$;

-- Registra una partida y devuelve lo que guardo la base.
create or replace function public.pgtap_record_as(
  p_user uuid, p_nonce uuid, p_game text, p_score integer, p_daily date, p_handle text
)
returns table (points integer, score integer, season text)
language plpgsql
as $fn$
declare
  v_points integer;
  v_score integer;
  v_season text;
begin
  set local role authenticated;
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text,
    true
  );

  select r.points, r.score, r.season
    into v_points, v_score, v_season
    from public.record_game_run(p_nonce, p_game, p_score, p_daily, p_handle) r;

  reset role;
  perform set_config('request.jwt.claims', '', true);
  return query select v_points, v_score, v_season;
end;
$fn$;

-- Intenta registrar y devuelve 'ok' o el SQLSTATE con su mensaje
-- ('23514 nonce_invalid'), para que una partida rechazada no aborte la
-- transaccion de las pruebas y para que cada asercion pueda exigir el motivo.
create or replace function public.pgtap_record_state(
  p_user uuid, p_nonce uuid, p_game text, p_score integer, p_daily date, p_handle text
)
returns text
language plpgsql
as $fn$
declare
  v_state text;
begin
  set local role authenticated;
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text,
    true
  );

  begin
    perform * from public.record_game_run(p_nonce, p_game, p_score, p_daily, p_handle);
    v_state := 'ok';
  exception when others then
    v_state := sqlstate || ' ' || sqlerrm;
  end;

  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_state;
end;
$fn$;

-- Intenta el insert directo que la migracion tiene que haber cerrado.
create or replace function public.pgtap_direct_insert_state(p_user uuid)
returns text
language plpgsql
as $fn$
declare
  v_state text;
begin
  set local role authenticated;
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text,
    true
  );

  begin
    insert into public.game_scores
      (user_id, handle, game, score, points, season, daily, run_nonce)
    values
      (p_user, 'probador', 'memory', 1, 40,
       to_char(now() at time zone 'utc', 'YYYY-MM'), null, gen_random_uuid());
    v_state := 'ok';
  exception when others then
    v_state := sqlstate;
  end;

  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v_state;
end;
$fn$;

-- ---------------------------------------------------------------------------
-- 13-14: la RPC corre como dueno y el baremo se usa donde tiene que usarse.
--
-- 13 no repite `has_function`: llamarla (16-19) ya prueba que existe con esa
-- firma. Lo que ninguna llamada prueba sola es que sea `security definer`, que
-- es lo que permite escribir a quien no tiene `insert` en la tabla.
--
-- 14 es la unica asercion que ve `league_score`. Borrar
-- 20261113130000_league_score_baremo_unico deja el trigger con su copia y la
-- base se comporta igual, asi que solo el texto de las dos funciones delata
-- que el baremo vive en un sitio y no en dos.
-- ---------------------------------------------------------------------------
select ok(
  (select prosecdef from pg_proc
    where oid = 'public.record_game_run(uuid,text,integer,date,text)'::regprocedure),
  'record_game_run corre como dueno (security definer)'
);
select ok(
  has_function('public', 'league_score', array['text', 'integer'])
  and pg_get_functiondef('public.game_scores_guard()'::regprocedure) like '%league_score%'
  and pg_get_functiondef(
        'public.record_game_run(uuid,text,integer,date,text)'::regprocedure
      ) like '%league_score%',
  'existe league_score y el trigger y la RPC pagan con el, no con una copia'
);

-- 15-16: quien no puede escribir ni pagar por su cuenta. El privilegio de
-- `start_game_run` no se repite: ya esta en la seccion 1-12.
select ok(
  not has_function_privilege(
    'authenticated',
    'public.consume_game_run(uuid,text)'::regprocedure, 'execute'
  ),
  'authenticated ya no puede gastar nonces por su cuenta'
);
select ok(
  not has_function_privilege(
    'authenticated', 'public.league_score(text,integer)'::regprocedure, 'execute'
  ),
  'el baremo no es una herramienta del cliente'
);

-- ---------------------------------------------------------------------------
-- 17: el camino a PostgREST, cerrado. 42501 = permission denied. Se compara
-- el codigo y no el texto, que cambia con el locale de la base.
-- ---------------------------------------------------------------------------
select is(
  public.pgtap_direct_insert_state('11111111-1111-4111-8111-111111111111'),
  '42501',
  'un insert directo como authenticated falla por permisos (42501)'
);

-- ---------------------------------------------------------------------------
-- 18-20: registrar paga lo que manda el baremo, y la temporada es de la base.
-- ---------------------------------------------------------------------------
create temp table t_ok as
  select *
    from public.pgtap_record_as(
      '11111111-1111-4111-8111-111111111111',
      public.pgtap_start_as('11111111-1111-4111-8111-111111111111', 'memory'),
      'memory', 3, null, 'probador'
    );
select is((select points from t_ok), 120, 'memory: 3 rondas se pagan como 120 puntos');
select is((select score from t_ok), 3, 'memory: la marca se guarda tal cual (3 rondas)');
select is(
  (select season from t_ok),
  to_char(now() at time zone 'utc', 'YYYY-MM'),
  'la temporada la pone la base, no el cliente'
);

-- ---------------------------------------------------------------------------
-- 21-22: la marca por encima del techo se recorta antes de pagar. Es lo que el
-- trigger de 20261113090000 no hacia con `score`, y aqui si.
-- ---------------------------------------------------------------------------
create temp table t_clamp as
  select *
    from public.pgtap_record_as(
      '11111111-1111-4111-8111-111111111111',
      public.pgtap_start_as('11111111-1111-4111-8111-111111111111', 'impulse'),
      'impulse', 25000, null, 'probador'
    );

select is(
  (select score from t_clamp), 20000,
  'impulse: la marca se recorta al techo de 20 000 antes de guardarse'
);
select is(
  (select points from t_clamp), 20000,
  'impulse: por encima del techo se pagan 20 000, ni uno mas'
);

-- ---------------------------------------------------------------------------
-- 23: un solo uso. El segundo registro con el mismo nonce choca con
-- `used_at is null` dentro de `consume_game_run` y la RPC lo llama
-- `nonce_invalid`; se exige el motivo, no solo el 23514, que tambien es
-- points_mismatch y daily_not_today.
-- ---------------------------------------------------------------------------
create temp table t_repeat as
  select public.pgtap_start_as('22222222-2222-4222-8222-222222222222', 'memory') as nonce;

do $do$
begin
  perform public.pgtap_record_state(
    '22222222-2222-4222-8222-222222222222',
    (select nonce from t_repeat),
    'memory', 1, null, 'probador'
  );
end;
$do$;

select is(
  public.pgtap_record_state(
    '22222222-2222-4222-8222-222222222222',
    (select nonce from t_repeat),
    'memory', 1, null, 'probador'
  ),
  '23514 nonce_invalid',
  'el mismo nonce no vale dos veces (23514 nonce_invalid)'
);

-- 24: un nonce de un juego no autoriza otro.
select is(
  public.pgtap_record_state(
    '11111111-1111-4111-8111-111111111111',
    public.pgtap_start_as('22222222-2222-4222-8222-222222222222', 'memory'),
    'impulse', 200, null, 'probador'
  ),
  '23514 nonce_invalid',
  'un nonce de memory no autoriza una partida de impulse (23514 nonce_invalid)'
);

-- 25: ni sirve a otro jugador.
select is(
  public.pgtap_record_state(
    '22222222-2222-4222-8222-222222222222',
    public.pgtap_start_as('11111111-1111-4111-8111-111111111111', 'memory'),
    'memory', 1, null, 'probador'
  ),
  '23514 nonce_invalid',
  'el nonce de un jugador no le sirve a otro (23514 nonce_invalid)'
);

-- 26: caducado no autoriza nada.
insert into public.game_runs (nonce, user_id, game, expires_at)
values (
  '33333333-3333-4333-8333-333333333333',
  '11111111-1111-4111-8111-111111111111',
  'reactor',
  now() - interval '1 minute'
);

select is(
  public.pgtap_record_state(
    '11111111-1111-4111-8111-111111111111',
    '33333333-3333-4333-8333-333333333333',
    'reactor', 1, null, 'probador'
  ),
  '23514 nonce_invalid',
  'un nonce caducado no se consume (23514 nonce_invalid)'
);

-- ---------------------------------------------------------------------------
-- 27: tope de 60 partidas por jugador y dia UTC. No basta con que la 61
-- falle: un tope mas bajo tambien la rechaza. Se exige el motivo
-- (`daily_run_cap`, no `daily_points_cap`) y que el dia quede en 60 filas.
-- ---------------------------------------------------------------------------
do $do$
declare
  v_i integer;
begin
  for v_i in 1..60 loop
    perform public.pgtap_record_state(
      '44444444-4444-4444-8444-444444444444',
      public.pgtap_start_as('44444444-4444-4444-8444-444444444444', 'memory'),
      'memory', 1, null, 'probador'
    );
  end loop;
end;
$do$;

create temp table t_cap as
  select public.pgtap_record_state(
    '44444444-4444-4444-8444-444444444444',
    public.pgtap_start_as('44444444-4444-4444-8444-444444444444', 'memory'),
    'memory', 1, null, 'probador'
  ) as state;

select ok(
  (select state from t_cap) = '53400 daily_run_cap'
  and (select count(*) from public.game_scores
        where user_id = '44444444-4444-4444-8444-444444444444') = 60,
  'la partida 61 queda fuera por daily_run_cap y el dia se queda en 60 partidas'
);

-- 28: cinco de 20 000 dejan el dia en el techo de 100 000 puntos. Igual: el
-- motivo tiene que ser `daily_points_cap` y la suma tiene que ser 100 000
-- exactos, no menos.
do $do$
declare
  v_i integer;
begin
  for v_i in 1..5 loop
    perform public.pgtap_record_state(
      '55555555-5555-4555-8555-555555555555',
      public.pgtap_start_as('55555555-5555-4555-8555-555555555555', 'impulse'),
      'impulse', 20000, null, 'probador'
    );
  end loop;
end;
$do$;

create temp table t_pcap as
  select public.pgtap_record_state(
    '55555555-5555-4555-8555-555555555555',
    public.pgtap_start_as('55555555-5555-4555-8555-555555555555', 'impulse'),
    'impulse', 20000, null, 'probador'
  ) as state;

select ok(
  (select state from t_pcap) = '53400 daily_points_cap'
  and (select coalesce(sum(points), 0) from public.game_scores
        where user_id = '55555555-5555-4555-8555-555555555555') = 100000,
  'pasado el techo queda fuera por daily_points_cap y el dia queda en 100 000 puntos'
);

-- ---------------------------------------------------------------------------
-- 29-30: la razon de la RPC. Un rechazo no quema el nonce: el mismo nonce se
-- puede reintentar, que es lo que no pasaba con los dos viajes. La 29 exige el
-- motivo (`daily_not_today`), no un 23514 cualquiera.
-- ---------------------------------------------------------------------------
create temp table t_retry as
  select public.pgtap_start_as('11111111-1111-4111-8111-111111111111', 'reactor') as nonce;

select is(
  public.pgtap_record_state(
    '11111111-1111-4111-8111-111111111111',
    (select nonce from t_retry),
    'reactor', 5, (now() at time zone 'utc')::date - 1, 'probador'
  ),
  '23514 daily_not_today',
  'una partida marcada como de ayer no entra (23514 daily_not_today)'
);
select is(
  public.pgtap_record_state(
    '11111111-1111-4111-8111-111111111111',
    (select nonce from t_retry),
    'reactor', 5, null, 'probador'
  ),
  'ok',
  'tras el fallo el nonce sigue valido: no se quema la partida'
);

select * from finish();

rollback;
