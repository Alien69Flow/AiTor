---
name: aitor-change-impact
description: Trace likely callers, data boundaries, deployment surfaces, and regression risks before changing AiTor interfaces or shared behavior.
license: MIT
---

# Impacto de cambios

Actívala cuando se cambien contratos, tipos compartidos, autenticación, políticas de RAG, esquema de datos, endpoints o código usado por varios módulos.

1. Traza el flujo desde entrada y validación hasta persistencia, respuesta y despliegue.
2. Localiza consumidores, tests, tipos compartidos, documentación y workflows que dependen del contrato.
3. Distingue la aplicación web, funciones API/Vercel, Supabase Edge Functions y backend que aún no se despliega.
4. Identifica compatibilidad hacia atrás, datos existentes, seguridad, privacidad, costes y recuperación ante fallo.
5. Propón verificaciones dirigidas por riesgo y actualiza sólo documentación directamente afectada.

Usa búsquedas acotadas y evidencia del repo; no infieras consumidores sólo por el nombre de un archivo.

## Origen

Adaptada de `change-impact` de ECC; ver [la licencia y atribución](../../../LICENSES/ECC-MIT.txt).
