# Arquitectura mínima de agentes en Ai Tor

**Estado:** diseño con inventario verificado sobre `main` en `12c719fc` (2026-12-10).
**Qué es:** las piezas mínimas para un bucle de automejora real, qué existe ya en el código y qué falta, y el primer workflow que se puede implementar en una rama.
**Qué no es:** un plan nuevo. El plan y los guardarraíles viven en [plan-superinteligencia.md](plan-superinteligencia.md). Este documento no lo repite: lo aterriza en ficheros y corrige lo que ya no es cierto.

## 0. Corrección al inventario del plan

La tabla de la sección 2 de `plan-superinteligencia.md` está desfasada. Dice que el runtime vive en `backend/agents/runtime/` y que **no está desplegado**. Desde el PR #247 el runtime está copiado y desplegado en `api/_shared/agent/`, y `backend/agents/runtime/` quedó como lo usan `src/agents/evaluation/runtime.ts` y `backend/integrations/supabase/edgeFunctionTools.ts`. Cualquier trabajo que empiece en `backend/` se queda fuera de producción.

## 1. Qué existe hoy, con ruta

| Pieza | Ruta real | Qué hace |
|---|---|---|
| Ruta del agente | `api/agent.ts` | `POST /api/agent`, desplegada. Tope de 500 caracteres por pregunta. |
| Registro de herramientas | `api/_shared/agent/toolRegistry.ts` | Valida entrada, aplica timeout, respeta riesgo y no ejecuta lo alto o crítico sin aprobación. |
| Motor de workflows | `api/_shared/agent/workflowEngine.ts` | Ejecuta un `WorkflowPlan` con tope de pasos y devuelve `runId`, estado y salidas. |
| Política | `api/_shared/agent/policyEngine.ts` | Decisión mínima por nivel de riesgo. |
| Tipos | `api/_shared/agent/types.ts` | `Planner`, `WorkflowPlan`, `WorkflowStep`, `ToolRequest`, `ToolResult`, `AuditEvent`, `AuditSink`. |
| Gateway de modelo | `api/_shared/agent/modelGateway.ts` | Esbozo, 690 bytes. No enruta por coste ni cachea. |
| Skills | `api/_shared/agent/skills.ts` y `skill-checks.ts` | Carga y comprueba skills; prueba en `tests/api/agent-skills.test.ts`. |
| Knowledge (RAG léxico) | `api/_shared/knowledge.ts` | Corpus curado, `retrieveKnowledge`, inyecta solo si cae en dominio. |
| Delegación | `api/telegram-webhook.ts` (`createManusTask`) y `api/manus-callback.ts` | Crea tareas en Manus y recibe el resultado. Sin estado durable. |
| Memoria y alertas | `api/_shared/thread-memory.ts`, `api/_shared/alerts.ts`, `api/_shared/redis.ts` | Escritas, pero apagadas: `redis.configured:false` en producción. |
| Dedupe | `api/_shared/update-dedupe.ts` y `-supabase.ts` | Redis o Postgres; el respaldo pide `SUPABASE_SERVICE_ROLE_KEY`, que falta. |
| Evaluación | `docs/suite-evaluacion.md` | Casos escritos, sin ejecutor. |

**Lo que de verdad hay desplegado y se puede demostrar:** una ruta que, ante una pregunta, busca en el corpus y devuelve el bloque o `null`. Un paso, sin modelo. Eso es todo. Cualquier afirmación mayor sobre «el agente» hoy no se sostiene.

## 2. Las seis piezas mínimas para automejora

1. **Observar.** Sin traza por ejecución no hay medida. Falta una tabla `agent_runs` (una fila por `runId`: pregunta, pasos, herramienta, salida, coste) y que el motor escriba en ella. Bloqueo real: escribir en Supabase necesita `SUPABASE_SERVICE_ROLE_KEY`, que hoy no está en Vercel.
2. **Proponer.** Un `Planner` que no sea fijo: que elija entre herramientas según la pregunta. Hoy `api/agent.ts` devuelve siempre un paso.
3. **Evaluar.** Un banco de preguntas con respuesta esperada y un ejecutor que dé nota. Sin esto, «mejorar» es una opinión.
4. **Decidir.** Humano. El plan ya lo fija y no se toca.
5. **Promover.** Salida única: PR en una rama, con nota antes y después.
6. **Parar.** Variable de entorno que apague el bucle sin desplegar.

## 3. Qué falta en cada capa, con criterio de salida

| Capa | Falta | Se cierra cuando |
|---|---|---|
| Agentes que automaticen | Planificador con 2–3 herramientas reales y plan variable | Dos preguntas distintas dan planes distintos y una herramienta caída no tumba la respuesta |
| Delegación | Estado de la tarea delegada (tabla o Redis) y reintento | Un `task_stopped` perdido se recupera sin duplicar el mensaje |
| Escala | Tope de concurrencia por actor y caché por hash de pregunta | Dos peticiones idénticas hacen una sola recuperación |
| Skills | Versión, herramientas permitidas y riesgo por skill, exigidos al cargar | Una skill que pide una herramienta no declarada no carga |
| RAG | Medida de recuperación (recall y cita válida) y umbral en la suite | Un comando imprime las dos cifras |
| Workflows | Cola durable con estados y reintentos | Matar el proceso a mitad no duplica efectos |
| Rentabilización | Libro de asientos con coste real medido | El cierre diario cuadra |
| Tokenización | Direcciones y red verificadas antes de enseñar nada | El paywall solo muestra lo verificado |

## 4. Primer workflow real que se puede hacer en una rama

**Nombre:** `answer.verified` — responder con cita y, si no cita, reparar una vez.

**Por qué este y no otro:** usa piezas que ya están desplegadas (motor, registro, knowledge), no necesita Redis ni ninguna credencial nueva, y produce la primera medida que el resto del plan necesita: **cuántas respuestas traen cita válida**. Es el embrión de «Observar» y «Evaluar».

**Plan que construye el planificador (reglas, sin modelo):**

1. `knowledge.lookup` con la pregunta tal cual.
2. `answer.verify` con el bloque recuperado: ¿hay bloque y responde a la pregunta?
3. Solo si el paso 2 falla: `knowledge.lookup` otra vez, con la pregunta más las dos palabras de contenido más raras, una sola vez.

**Salida de la ruta:** `{ status, answer, cited, steps, runId, repaired }`. `cited` es la medida; `repaired` dice si hizo falta el segundo intento.

**Ficheros:**

- `api/_shared/agent/planners/answerVerified.ts` (nuevo): el planificador de 3 pasos con la regla de reparación.
- `api/_shared/agent/tools/answerVerify.ts` (nuevo): función pura, sin red. Riesgo `low`, sin aprobación.
- `api/_shared/agent/tools/knowledgeLookup.ts` (nuevo): mueve el `knowledge.lookup` que hoy está dentro de `api/agent.ts`.
- `api/agent.ts`: usa el planificador nuevo y devuelve `cited` y `repaired`.
- `tests/api/agent-verified.test.ts` (nuevo): cuatro casos.

**Casos de prueba:**

1. Pregunta del dominio con bloque: `status: completed`, `cited: true`, `repaired: false`, un solo `lookup`.
2. Pregunta fuera de dominio: `cited: false`, `repaired: true`, dos `lookup`, respuesta `null` sin inventar contexto.
3. Segunda búsqueda que sí encuentra: `repaired: true` y `cited: true`.
4. `knowledge.lookup` que lanza: `status: failed` con error legible y sin reintento infinito.

**Se cierra cuando:** `npx tsc -p tsconfig.api.json` pasa, los cuatro casos están en verde y `POST /api/agent` devuelve `cited` y `runId` en el preview.

**Rama propuesta:** `feat/agent-answer-verified`, corta desde `main`, sin tocar `backend/` y sin migraciones.

## 5. Orden después de ese workflow

1. `agent_runs` en Supabase (necesita la service key) para que `cited` y el coste queden guardados.
2. Banco de evaluación con 20 preguntas reales y nota por versión.
3. Planificador con una tercera herramienta (crear alerta) y su política.
4. Estado durable para las tareas delegadas a Manus.

## 6. Riesgos que este documento no esconde

- Sin `SUPABASE_SERVICE_ROLE_KEY` o Redis, nada durable existe: ni trazas, ni memoria, ni alertas.
- El RAG es léxico. Medirlo antes de cambiarlo, o se cambia a ciegas.
- Un planificador sin banco de evaluación se puede mejorar hacia el vacío: sube la nota de lo que se mide y baja lo que no.
- Nada de esto se ha ejecutado: el documento se apoya en lectura de código, no en una ejecución.
