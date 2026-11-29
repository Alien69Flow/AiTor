-- Temporal: una aserción en rojo para comprobar que el paso emite una
-- anotación con fichero y línea. Vive sólo en `tmp/pgtap-anotaciones`.
begin;
select plan(2);

select ok(true, 'pasa la primera');
select ok(false, 'fallo forzado para ver la anotación');

select * from finish();
rollback;
