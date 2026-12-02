-- `start_game_run` quedaba ejecutable por cualquiera con la clave anon.
--
-- PostgreSQL concede EXECUTE a PUBLIC en cada función nueva, así que el
-- `grant execute on function public.start_game_run(text) to authenticated` de
-- 20261112150000 no restringía nada: quitaba lo que ya estaba concedido a todo
-- el mundo y volvía a conceder lo mismo a un rol que ya lo tenía por herencia.
-- El privilegio efectivo para anon seguía puesto, y lo único que separaba la
-- función de la calle era el `if v_user is null` de dentro.
--
-- Se revoca el privilegio, no la comprobación: las dos barreras se quedan, y
-- cada una tapa lo que la otra no ve. Si mañana alguien reescribe la función y
-- olvida el `if v_user is null`, el privilegio ya no está; y si alguien vuelve a
-- conceder EXECUTE a PUBLIC, la comprobación sigue cortando.
--
-- `service_role` tampoco lo necesita: `api/league.ts` llama al RPC con el JWT
-- del jugador, nunca con la clave de servicio. Si algún día lo necesita, va en
-- su propia migración y con su motivo escrito, no colado en ésta.

revoke execute on function public.start_game_run(text) from public, anon;

-- Sin efecto práctico sobre `authenticated` —ya lo tenía por el GRANT de la
-- migración de la liga—, pero explícito: es el único rol que emite nonces, y
-- así este fichero dice lo que quiere decir sin depender de la herencia.
grant execute on function public.start_game_run(text) to authenticated;
