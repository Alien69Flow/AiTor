---
name: aitor-api-design
description: Design and review AiTor HTTP APIs, webhooks, and Supabase function contracts with explicit validation, authentication, errors, and compatibility.
license: MIT
---

# Diseño de APIs AiTor

Actívala al crear o modificar endpoints, webhooks o contratos de Supabase.

1. Revisa rutas y helpers existentes (`api/_shared/http.ts`, CORS, autenticación, límites y tipos); no impongas REST a una interfaz que ya tenga otro contrato.
2. Define método, entrada/salida, límites de tamaño, autenticación/autorización, estados HTTP, errores y comportamiento idempotente.
3. Valida toda entrada no confiable en el servidor y limita campos, coste, tasa y efectos secundarios.
4. Conserva compatibilidad de consumidores; comprueba clientes, webhooks, tipos, pruebas y despliegue que dependan del contrato.
5. No expongas claves de servicio, trazas internas ni datos privados. Añade contratos de prueba para éxitos y fallos relevantes.

Antes de implementar, confirma si una ruta Vercel, una función Supabase o una API pública es el destino real.

## Origen

Adaptada de `api-design` de ECC; ver [la licencia y atribución](../../../LICENSES/ECC-MIT.txt).
