-- Temporal: una aserción en rojo para comprobar que el paso emite una
-- anotación con fichero y línea. Vive sólo en `tmp/pgtap-anotaciones`.
begin;

set local search_path = public, extensions;
create extension if not exists pgtap with schema extensions;

select plan(2);

select ok(true, 'pasa la primera');
select ok(false, 'fallo forzado para ver la anotación');

select * from finish();
rollback;
