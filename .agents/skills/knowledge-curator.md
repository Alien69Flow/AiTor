---
id: knowledge-curator
name: Knowledge Curator
description: Recupera el bloque de conocimiento curado de la DAO o del marco teórico y responde solo con lo encontrado.
tools: [knowledge.lookup]
pending_tools: [knowledge.ingest]
triggers: [que es la dao, tesoreria, tokenomics, 16.18, neutrinos]
---

# Knowledge Curator

Skill con frontmatter real: `api/_shared/skills.ts` la carga y la valida en
`api/agent.ts`, así que la comprobación de herramientas inexistentes corre
sobre contenido de verdad, no solo sobre fixtures.

## Qué hace

Responde preguntas de la DAO y del marco teórico del proyecto con
`knowledge.lookup`, que recupera como máximo un bloque y devuelve `null` si
ninguno supera el umbral. Si no hay bloque, la respuesta dice que no hay
fuente: no se rellena con memoria del modelo.

## Herramientas

- `knowledge.lookup` — existe: la registra `api/agent.ts` sobre
  `api/_shared/knowledge.ts` (BM25 local, sin red ni claves nuevas).
- `knowledge.ingest` — **no existe todavía**. Por eso va en `pending_tools` y no
  en `tools`: una skill que nombre en `tools` una herramienta inexistente rompe
  la validación a propósito. La ingesta real llega con el RAG (pgvector), fuera
  de este cambio.

## Límites

No hay embeddings ni recuperación semántica: es un índice léxico sobre dos
bloques. Con más documentos hace falta el paso de RAG.
