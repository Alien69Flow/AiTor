-- pgTAP: el nonce de partida y la unica puerta de escritura de la liga.
--
-- Cubre en un solo fichero los tres frentes del nonce:
--
--   · `20261112150000_game_league_anticheat`: hay nonce, es de un solo uso,
--     no cruza de juego ni de jugador, y caduca.
--   · `20261113120000_game_league_record_run`: el cliente ya no escribe en
--     `game_scores` ni gasta nonces; `record_game_run` hace ambas cosas en una
--     transaccion, asi que un fallo no quema la partida.
--   · `20261113130000_league_score_baremo_unico`: el baremo vive una sola vez
--     en `league_score`; la RPC recorta y paga con el y el trigger recalcula
--     con el para comparar.
--
-- Antes eran dos suites probando el mismo ciclo de vida —`record_game_run.sql`
-- en `main`, `record_game_run_rpc.sql` en la rama— y quedarse con las dos era
-- asegurarse de que una se quedaba atras.
--
-- Se ejecuta como `postgres` (es lo que usa `supabase test db`); la sesion se
-- simula con `request.jwt.claims`, de donde `auth.uid()` saca el `sub`. Los
-- ayudantes cambian de rol a `authenticated` porque lo que se prueba ahi es el
-- contrato del cliente: emitir si, escribir y gastar no.
--
-- Ejecutar en local (necesita Docker):
--   supabase start
--   supabase test db supabase/tests/record_game_run.sql
--
-- Todo va en una transaccion que acaba en `rollback`.

begin;

set local search_path = public, extensions;
create extension if not exists pgtap with schema extensions;

select plan(25);

-- ---------------------------------------------------------------------------
-- Cuatro cuentas, una por escenario: u1 juega y reintenta, u2 hace de otro
-- jugador, u3 llena el tope de 60 partidas y u4 el de 100 000 puntos. Los topes
-- se cuentan por jugador y dia, asi que no deben contaminarse entre pruebas.
-- Van con las mismas columnas que el resto de suites: `auth.users` exige
-- `instance_id`, `aud` y `role`.
-- ---------------------------------------------------------------------------
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data
)
values
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'pgtap-run-1@example.test', '',
   now(), now(), now(), '{"provider":"email","providers":["email"]}', '{}'),
  ('22222222-2222-4222-8222-222222222222', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'pgtap-run-2@example.test', '',
   now(), now(), now(), '{"provider":"email","providers":["email"]}', '{}'),
  ('44444444-4444-4444-8444-444444444444', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'pgtap-run-3@example.test', '',
   now(), now(), now(), '{"provider":"email","providers":["email"]}', '{}'),
  ('55555555-5555-4555-8555-555555555555', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'pgtap-run-4@example.test', '',
   now(), now(), now(), '{"provider":"email","providers":["email"]}', '{}')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Ayudantes. La RPC lee `auth.uid()`, asi que hay que ponerse en
-- `authenticated` con las claims del jugador, igual que haria PostgREST.
--
-- Van SIN `security definer` a proposito: `SET ROLE` no se puede ejecutar
-- dentro de una funcion de ese tipo. Como el fichero corre como `postgres`
-- (superusuario), una funcion normal puede cambiar de rol y volver.
--
-- Las claims se ponen con `set_config` y no con `SET`: `SET` solo acepta
-- literales y `json_build_object(...)` ahi es un error de sintaxis.
-- ---------------------------------------------------------------------------

-- Emite un nonce como lo haria el navegador: llama a `start_game_run`.
create or replace function public.pgtap_start_as(p_user uuid, p_game text)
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

-- Intenta registrar y devuelve 'ok' o el SQLSTATE del fallo. Asi una partida
-- rechazada no aborta la transaccion de las pruebas.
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
    v_state := sqlstate;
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
-- 1-9: la forma de lo que se va a probar y quien puede hacer que.
-- ---------------------------------------------------------------------------
select has_table('public', 'game_runs', 'existe game_runs');
select col_is_pk('public', 'game_runs', 'nonce', 'el nonce es la clave de la tabla');
select has_function('public', 'start_game_run', array['text'], 'existe start_game_run');
select has_function('public', 'consume_game_run', array['uuid', 'text'], 'existe consume_game_run');
select has_function(
  'public', 'record_game_run',
  array['uuid', 'text', 'integer', 'date', 'text'],
  'existe record_game_run con la firma que llama api/league.ts'
);
select has_function('public', 'league_score', array['text', 'integer'], 'existe league_score');

select ok(
  has_function_privilege(
    'authenticated', 'public.start_game_run(text)'::regprocedure, 'execute'
  ),
  'authenticated puede emitir nonces'
);
select ok(
  not has_function_privilege(
    'authenticated', 'public.consume_game_run(uuid,text)'::regprocedure, 'execute'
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
-- 10: el camino a PostgREST, cerrado.
-- 42501 = permission denied. Se compara el codigo y no el texto, que cambia
-- con el locale de la base.
-- ---------------------------------------------------------------------------
select is(
  public.pgtap_direct_insert_state('11111111-1111-4111-8111-111111111111'),
  '42501',
  'un insert directo como authenticated falla por permisos (42501)'
);

-- ---------------------------------------------------------------------------
-- 11-12: emitir devuelve exactamente una fila, fechada hoy en UTC.
-- ---------------------------------------------------------------------------
create temp table t_run as
  select public.pgtap_start_as('11111111-1111-4111-8111-111111111111', 'impulse') as nonce;

select is((select count(*)::int from t_run), 1, 'start_game_run devuelve una fila');
select is(
  (select r.day
     from public.game_runs r
    where r.nonce = (select nonce from t_run)),
  (now() at time zone 'utc')::date,
  'el nonce queda fechado hoy en UTC'
);

-- ---------------------------------------------------------------------------
-- 13-15: registrar paga lo que manda el baremo, y la temporada es de la base.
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
-- 16-17: la marca por encima del techo se recorta antes de pagar. Es lo que el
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
-- 18: un solo uso. El segundo registro con el mismo nonce choca con
-- `used_at is null` dentro de `consume_game_run`.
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
  '23514',
  'el mismo nonce no vale dos veces (23514 nonce_invalid)'
);

-- 19: un nonce de un juego no autoriza otro.
select is(
  public.pgtap_record_state(
    '11111111-1111-4111-8111-111111111111',
    public.pgtap_start_as('22222222-2222-4222-8222-222222222222', 'memory'),
    'impulse', 200, null, 'probador'
  ),
  '23514',
  'un nonce de memory no autoriza una partida de impulse'
);

-- 20: ni sirve a otro jugador.
select is(
  public.pgtap_record_state(
    '22222222-2222-4222-8222-222222222222',
    public.pgtap_start_as('11111111-1111-4111-8111-111111111111', 'memory'),
    'memory', 1, null, 'probador'
  ),
  '23514',
  'el nonce de un jugador no le sirve a otro'
);

-- 21: caducado no autoriza nada.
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
  '23514',
  'un nonce caducado no se consume'
);

-- ---------------------------------------------------------------------------
-- 22: tope de 60 partidas por jugador y dia UTC.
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

select is(
  public.pgtap_record_state(
    '44444444-4444-4444-8444-444444444444',
    public.pgtap_start_as('44444444-4444-4444-8444-444444444444', 'memory'),
    'memory', 1, null, 'probador'
  ),
  '53400',
  'la partida 61 del dia queda fuera por daily_run_cap'
);

-- 23: cinco de 20 000 dejan el dia en el techo de 100 000 puntos.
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

select is(
  public.pgtap_record_state(
    '55555555-5555-4555-8555-555555555555',
    public.pgtap_start_as('55555555-5555-4555-8555-555555555555', 'impulse'),
    'impulse', 20000, null, 'probador'
  ),
  '53400',
  'pasado el techo de 100 000 puntos la fila no entra'
);

-- ---------------------------------------------------------------------------
-- 24-25: la razon de la RPC. Un rechazo no quema el nonce: el mismo nonce se
-- puede reintentar, que es lo que no pasaba con los dos viajes.
-- ---------------------------------------------------------------------------
create temp table t_retry as
  select public.pgtap_start_as('11111111-1111-4111-8111-111111111111', 'reactor') as nonce;

select is(
  public.pgtap_record_state(
    '11111111-1111-4111-8111-111111111111',
    (select nonce from t_retry),
    'reactor', 5, (now() at time zone 'utc')::date - 1, 'probador'
  ),
  '23514',
  'una partida marcada como de ayer no entra (daily_not_today)'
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
