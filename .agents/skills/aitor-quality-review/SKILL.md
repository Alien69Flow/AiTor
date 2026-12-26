---
name: aitor-quality-review
description: Review AiTor diffs for concrete correctness, security, privacy, and silent-failure issues with actionable evidence and low false-positive noise.
license: MIT
---

# Revisión de calidad AiTor

Actívala tras cambios de código o al revisar un PR.

1. Lee el diff y contexto/callers/tests antes de opinar.
2. Busca defectos demostrables de lógica, contratos, autorización, privacidad, manejo de errores y efectos secundarios.
3. Sigue valores de entrada hasta el resultado e identifica escenario reproducible; cita archivo y línea.
4. No conviertas preferencias de estilo, código sin uso confirmado o una hipótesis sin impacto en un hallazgo.
5. Ordena hallazgos por severidad, explica el efecto y sugiere una corrección concreta. Cero hallazgos es un resultado válido.

No presentes el código escrito pero no desplegado como fallo en producción sin demostrar que se ejecuta.

## Origen

Adaptada de `code-reviewer`, `silent-failure-hunter` y `agent-evaluator` de ECC; ver [la licencia y atribución](../../../LICENSES/ECC-MIT.txt).
