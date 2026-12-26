---
name: aitor-backend-patterns
description: Build and review AiTor server-side code, Supabase access, caching, and background work using the repository's real runtime boundaries.
license: MIT
---

# Patrones de backend AiTor

Actívala para código en `api/`, `backend/`, scripts de servidor o Supabase.

- Lee los handlers y utilidades vecinos antes de introducir una nueva capa o patrón.
- Valida entradas y permisos en el límite servidor; aplica mínimo privilegio, CORS, rate limits e idempotencia según el flujo.
- Sigue el manejo de errores tipado de `_shared/http.ts` y clasifica fallos de proveedor/red/cuota sin ocultar errores.
- Para datos, comprueba esquema, RLS, índices, paginación y acceso con credenciales de usuario frente a credenciales privilegiadas.
- Para memoria/caché, verifica TTL, aislamiento por usuario, fallos sin servicio y límites de tamaño.
- Confirma cómo se despliega cada función. El código existente en `backend/agents` no se considera activo sólo por existir.

No añadas colas, abstracciones de repositorio o procesos residentes sin un requisito y destino de despliegue reales.

## Origen

Adaptada de `backend-patterns` de ECC; ver [la licencia y atribución](../../../LICENSES/ECC-MIT.txt).
