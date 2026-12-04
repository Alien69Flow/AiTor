-- Prueba de mutación: subir el tope diario de 60 partidas a 61.
--
-- Si la suite muerde, la aserción de `daily_run_cap` se pone roja: la partida
-- 61 del día entra cuando no debe.
--
-- No va a main: es una rama de prueba y se borra al terminar.
create or replace function public.game_scores_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_runs integer;
  v_points bigint;
  v_expected integer;
begin
  if new.run_nonce is null then
    raise exception 'missing_run_nonce' using errcode = '23514';
  end if;

  if not exists (
    select 1
      from public.game_runs r
     where r.nonce = new.run_nonce
       and r.user_id = new.user_id
       and r.game = new.game
       and r.used_at is not null
  ) then
    raise exception 'unknown_run_nonce' using errcode = '23514';
  end if;

  -- Los puntos no vienen del cliente: salen del baremo.
  select ls.points into v_expected
    from public.league_score(new.game, new.score) as ls;

  if new.points <> v_expected then
    raise exception 'points_mismatch' using errcode = '23514';
  end if;

  if new.daily is not null and new.daily <> (now() at time zone 'utc')::date then
    raise exception 'daily_not_today' using errcode = '23514';
  end if;

  select count(*), coalesce(sum(s.points), 0)
    into v_runs, v_points
    from public.game_scores s
   where s.user_id = new.user_id
     and s.created_at >= (date_trunc('day', now() at time zone 'utc') at time zone 'utc');

  if v_runs >= 61 then
    raise exception 'daily_run_cap' using errcode = '53400';
  end if;

  if v_points + new.points > 100000 then
    raise exception 'daily_points_cap' using errcode = '53400';
  end if;

  return new;
end;
$$;

drop trigger if exists game_scores_guard on public.game_scores;
create trigger game_scores_guard
  before insert on public.game_scores
  for each row execute function public.game_scores_guard();
