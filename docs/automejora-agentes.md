# Automejora de agentes: lo que se puede construir y lo que no

**Estado:** primera pieza en código (`src/agents/self-improvement.ts`, con
`src/agents/self-improvement.test.ts`). **No** es una fase hecha: no tiene
sonda de producción. La tabla de fases sigue siendo la de `ROADMAP.md`.

La petición era que AiTor fuese «una superinteligencia con automejora recursiva»
y que los agentes se ampliasen para automatizar, delegar, escalar, rentabilizar y
tokenizar, con skills, RAG y workflows. Esto separa esa frase en lo que se puede
entregar y lo que no, y deja lo uno por escrito antes de escribir más agentes.

## 1. Lo que no se puede prometer

- **«Superinteligencia» no es una pieza de software.** No hay PR que la
despliegue, y decir lo contrario es lo que ya pasó en este repositorio: `AGENTS.md`
y `AUTOMATIONS.md` presentaban el swarm, la publicación en redes y los escaneos
como hechos cuando ningún proceso los arrancaba; el `ROADMAP` lo corrigió dejando
las fases 9–14 en ⏭.
- **Automejora sin medición no es mejora: es cambio sin control.** Un bucle que
se despliega solo no se puede revisar; uno que se mide se puede rechazar con un
dato delante.
- **Auto-despliegue de código generado por el modelo.** No. Un cambio que no se
ha medido no se puede revertir con criterio, y el bucle sería más rápido que
quien lo vigila.

## 2. Lo que sí: un bucle con puerta

| Paso | Qué es | Hoy |
|---|---|---|
| Medir | un juego de casos con su pregunta y lo que una respuesta correcta cita | casos escritos en RAG (`src/agents/knowledge.test.ts`), sin banco de evaluación |
| Comparar | caso a caso: qué gana, qué rompe, qué no se midió | **esta rama** (`compare`) |
| Decidir | só pasa a la puerta humana si no rompe, no deja huecos, cabe en presupuesto y mejora | **esta rama** (`gate`) |
| Aprobar | una persona con nombre y motivo; lo rechazado no se aprueba | **esta rama** (`approve`) |
| Desplegar | subir la versión aprobada | no existe: nada despliega `backend/` |
| Observar y volver | medir en producción y restaurar la versión anterior | **esta rama** deja el registro (`previous`), falta la medición |

## 3. Qué hay ya (inventario real)

- `src/agents/`: tipos y contratos probados: `types.ts` (skills, citas,
delegación), `registry.ts`, `orchestrator.ts` (ruta → delegación → composición),
`subagents.ts`, `knowledge.ts` (RAG por pasajes con citas), `skills-runner.ts` y
`src/lib/ai-skills.ts` (a qué fuente va cada pregunta).
- `backend/agents/`: supervisor, orchestrator, manus, accio, marketAnalyzer,
portfolioManager, securityAgent, socialMediaManager, tradingSignals y
`runtime/` (modelGateway, policyEngine, toolRegistry, workflowEngine, types con
`requiresApproval` y audit sink).
- `backend/rag/` (knowledge, marketKnowledge, socialKnowledge) y
`backend/workflows/` (marketLoops, monetizationLoop, socialAutomationLoops,
socialProposalQueue).
- `.agents/skills/*.md`, `AGENTS.md`, `AUTOMATIONS.md`, `Skill.md`, `ROADMAP.md`.

**El agujero no es que falten agentes.** `AUTOMATIONS.md` lo dice en su primera
línea —«nada de esto está en marcha»— y `ROADMAP.md` deja las fases 9 y 10 en
⏭. Añadir un agente más sin un runner y sin una medición produce más código
que nadie arranca, que es exactamente lo que el repositorio ya tuvo que corregir.

## 4. Lo que añade esta rama

`src/agents/self-improvement.ts` es la puerta, en dato plano y sin red:

- `summarize(report)` — casos, aciertos y gasto real de una pasada. Un caso
repetido en el mismo informe lanza: no es un dato, es un fallo de medición.
- `compare(campeona, retadora)` — gana, rompe, igual, no medido y nuevo, caso a caso.
- `gate(campeona, retadora, presupuesto)` — decide `waiting_approval` o `rejected`:
  - una versión no compite consigo misma;
  - un caso que la campeona pasaba y la retadora no midió cierra el paso: **sin medir no es mejorar**;
  - un caso que se rompe cierra el paso, aunque se ganen cinco: **no se cambia lo que funcionaba**;
  - techos por pasada de tokens, por pasada de gasto y por día UTC, sumando lo ya gastado;
  - mejora = un caso que pasa y antes no, o el mismo resultado con menos gasto;
  - con mejora y presupuesto, **nunca despliega**: devuelve `waiting_approval`.
- `approve(decision, { actorId, reason, at })` — sólo desde `waiting_approval`; exige quién y un motivo de al menos 10 caracteres.
- `revert(promotion)` — devuelve la versión campeona que la aprobación dejó apuntada.

No genera propuestas, no llama a un modelo y no despliega nada.

**Comprobación:** `npx vitest run src/agents/self-improvement.test.ts`. Los tests
son los casos hostiles: gana de media rompiendo un caso, se pasa de tokens, se
pasa del presupuesto del día, no mide un caso, no mejora nada, intenta aprobarse
sola y vuelve atrás.

## 5. Etapas siguientes (cada una con criterio y comprobación)

| Etapa | Qué | Comprobación |
|---|---|---|
| E1 | esta puerta y sus tests | `npx vitest run src/agents/self-improvement.test.ts` |
| E2 | un único runner desplegado: una ruta que llame a `backend/agents/runtime/workflowEngine` con `audit` | `npm run verify:prod -- --only=agentes` (nueva sonda): una petición real devuelve `runId` y deja `tool_completed` en el registro |
| E3 | delegación durable: cola con `agent_runs` en Supabase, `claim`/`finish` por RPC, techo por run y latido | pgTAP: dos workers no cogen el mismo run; un run sin latido vuelve a la cola |
| E4 | RAG medido: casos de dominio y **uno de control**, como la fase 4 | la pregunta de control no recupera ningún pasaje |
| E5 | workflows con aprobación humana (fase 10) usando `requiresApproval` del runtime y la puerta de esta rama para cambiar una skill | aprobar/rechazar deja quién y cuándo; lo rechazado no se ejecutó |
| E6 | rentabilizar: `Usage` por run → créditos, con `backend/workflows/monetizationLoop.ts` | el gasto del mes cuadra con los recibos, no con una estimación |

Sobre **tokenizar**: lo tokenizable de forma honesta es la **contabilidad de
uso** (créditos por run medido), no el modelo ni el agente. Publicar un token que
represente capacidad de cómputo exige aviso legal, límites de emisión y una clave
que nunca salga del servidor; nada de eso existe hoy, y por eso no está en esta
rama.

## 6. Límites de esta propuesta

- No promete recursión infinita: el bucle es finito (medir → decidir → aprobar),
con presupuesto obligatorio y vuelta atrás registrada.
- No toca código en producción: sólo versiones de skills y workflows.
- No sustituye a la revisión: la puerta humana es el paso, no un aviso.

## 7. Cómo comprobarlo hoy

```bash
npx vitest run src/agents/self-improvement.test.ts
npm run typecheck
npm run lint
```

`npm run verify:prod` todavía no tiene un `--only=agentes`: esa sonda es la
etapa E2, y sin ella esta pieza es código probado, no una fase hecha.
