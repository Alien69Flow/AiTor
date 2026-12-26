---
name: aitor-testing
description: Choose focused unit, integration, contract, and browser tests for AiTor changes and prevent regressions in agent behavior.
license: MIT
---

# Pruebas de AiTor

Actívala al corregir un bug o añadir comportamiento, sobre todo en API, auth, datos o agentes.

1. Reproduce el caso con una prueba que falle antes del cambio, si es viable.
2. Usa Vitest y las fixtures/utilidades existentes; prueba contratos y efectos observables, no detalles triviales de implementación.
3. Cubre el camino válido y los límites de mayor riesgo: entrada inválida, error de proveedor, permiso denegado, duplicado/reintento y salida vacía, según la función.
4. Para agentes/RAG, usa preguntas sintéticas con resultados esperados verificables, citas y abstención fuera de corpus.
5. Usa pruebas E2E de Playwright sólo si la configuración y dependencias existen; no añadas un navegador ni dependencias sólo por costumbre.
6. Ejecuta primero el selector relacionado; escala a la suite o build cuando el cambio lo requiera y reporta con precisión lo que no se ejecutó.

## Origen

Adaptada de `tdd-workflow` y `e2e-testing` de ECC; ver [la licencia y atribución](../../../LICENSES/ECC-MIT.txt).
