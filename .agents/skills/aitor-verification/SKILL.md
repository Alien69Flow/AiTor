---
name: aitor-verification
description: Verify AiTor code changes against the actual requirement, project scripts, runtime surfaces, and changed-file diff before handoff.
license: MIT
---

# Verificación de cambios AiTor

Actívala al terminar código, antes de declarar resuelta una tarea o crear un PR.

1. Comprueba el diff completo y que el cambio satisface el requisito exacto, no sólo que compila.
2. Ejecuta las pruebas dirigidas y, según el área, los scripts existentes: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run edge:check` o las sondas documentadas.
3. Separa pruebas locales, comprobaciones con servicios reales y despliegues. No atribuyas a local una verificación de producción que no se hizo.
4. Revisa compatibilidad de tipos/consumidores, errores y rutas alternativas; confirma que nuevos archivos/documentos enlazados existen.
5. Informa el comando y el resultado. Declara explícitamente pruebas omitidas, bloqueadas o fallidas; no las presentes como aprobadas.

Usa el comando más pequeño suficiente y no ejecutes despliegues, migraciones ni operaciones en producción sin autorización.

## Origen

Adaptada de `verification-loop` de ECC; ver [la licencia y atribución](../../../LICENSES/ECC-MIT.txt).
