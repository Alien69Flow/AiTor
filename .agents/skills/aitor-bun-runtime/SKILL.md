---
name: aitor-bun-runtime
description: Select and verify Node.js, npm, and Bun commands for AiTor without changing the repository's pinned dependency state unexpectedly.
license: MIT
---

# Node y Bun en AiTor

AiTor declara Node.js `>=20` y contiene `bun.lock`; comprueba manifests y CI antes de cambiar de runtime.

- Sigue el gestor usado por la tarea y CI; no regeneres otro lockfile ni mezcles instalaciones sin una razón explícita.
- Para instalación reproducible, usa el comando frozen/ci del gestor cuando exista y esté documentado.
- Compara disponibilidad y compatibilidad de binarios (`node`, `npm`, `bun`) antes de interpretar «no hace nada» como error del proyecto.
- No uses `sudo` para ejecutar instaladores de paquetes del proyecto. No sugieras `curl | sh` como diagnóstico genérico.
- Tras cambios de dependencias, revisa el diff de lockfile y el estado de auditoría.

## Origen

Adaptada de `bun-runtime` de ECC; ver [la licencia y atribución](../../../LICENSES/ECC-MIT.txt).
