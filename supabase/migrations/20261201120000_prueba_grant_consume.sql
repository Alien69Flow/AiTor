-- Prueba de mutación: devolver al cliente el grant que la migración le quitó.
--
-- Si la suite muerde, la aserción del 42501 de `consume_game_run` se pone
-- roja: el cliente vuelve a poder gastar el nonce por su cuenta.
--
-- No va a main: es una rama de prueba y se borra al terminar.
grant execute on function public.consume_game_run(uuid, text) to authenticated;
