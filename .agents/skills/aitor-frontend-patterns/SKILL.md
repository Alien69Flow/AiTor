---
name: aitor-frontend-patterns
description: Build accessible and responsive AiTor React interfaces consistent with its routing, design tokens, data loading, and privacy boundaries.
license: MIT
---

# Patrones de interfaz AiTor

Actívala al cambiar React, navegación, formularios, estado o rendimiento en `src/`.

- Reutiliza componentes, tokens semánticos, rutas, carga diferida y patrones de error existentes; revisa la pantalla afectada antes de cambiar su arquitectura.
- Mantén los componentes enfocados, deriva estado cuando sea posible y evita efectos o memoización que no resuelvan un problema medido.
- Diseña estados de carga, vacío, error y desconexión; conserva accesibilidad de teclado, contraste y diseño móvil.
- Trata datos de usuario y credenciales como privados; no los envíes a analítica o servicios externos nuevos sin aprobación.
- Valida datos y permisos en servidor: ocultar un control en React no es autorización.
- Ejecuta pruebas de componente o navegador que ya existan y comprueba la ruta real con los estados límite relevantes.

## Origen

Adaptada de `frontend-patterns` de ECC; ver [la licencia y atribución](../../../LICENSES/ECC-MIT.txt).
