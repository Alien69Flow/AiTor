---
name: aitor-rag-engineering
description: Design and troubleshoot AiTor retrieval, project knowledge, citations, and agent context without inventing unsupported answers or exposing private data.
license: MIT
---

# Ingeniería RAG y conocimiento

Actívala al cambiar recuperación, embeddings, chunking, corpus, contexto de modelo o citas.

- Traza ingestión → normalización → segmentación → indexado → recuperación → filtros de acceso → contexto → respuesta.
- Mantén separación por dominio y usuario; documentos privados no se hacen visibles por estar indexados.
- Preserva procedencia suficiente para validar la respuesta. En conocimiento del repo, conserva ruta y líneas cuando estén disponibles.
- Evalúa preguntas representativas respondibles, preguntas sin evidencia, casos ambiguos y acceso cruzado no autorizado.
- Comprueba que el agente admita abstenerse cuando la recuperación está vacía o fuera de dominio; no conviertas baja similitud en hechos.
- Usa fixtures sintéticos para documentos privados y verifica filtros de publicación/autorización antes de ampliar el corpus.

Consulta la implementación y las evaluaciones reales de `src/agents/` y `api/_shared/knowledge.ts`; una skill no activa por sí sola la arquitectura.

## Origen

Adaptada de patrones ECC de `rag-pipeline-reviewer` y `eval-harness`; ver [la licencia y atribución](../../../LICENSES/ECC-MIT.txt).
