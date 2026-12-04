# Automejora de agentes: lo que se puede construir y lo que no

**Estado:** el camino real existe y se recorre en local: motor de workflows con
auditoria → medición obligatoria → puerta → aprobador de `env`. Hay tests y una
sonda que corre en el CI y lleva su propio control negativo. **No** hay
despliegue, ni créditos, ni un aprobador real: esto es una puerta medible, no
una superinteligencia. Las fases siguen siendo las de `ROADMAP.md`.

## 1. Lo que no se puede prometer

- **«Superinteligencia» no es una pieza de software.** `AGENTS.md` y
  `AUTOMATIONS.md` presentaban el swarm y la publicación en redes como hechos
  cuando nada los arrancaba; el `ROADMAP` lo corrigió dejando las fases 9–14 en ⏭.
- **Automejora sin medición no es mejora: es cambio sin control.**
- **Auto-despliegue de código generado por el modelo.** No.

## 2. El bucle, con su estado real

| Paso | Qué es | Estado |
|---|---|---|
| Medir | un caso con su pregunta y lo que una respuesta correcta cita | sin banco de evaluación; la RAG ya tiene casos en `knowledge.test.ts` |
| Ejecutar | `backend/agents/runtime/workflowEngine` con `audit` | **hecho en local** (`self-improvement-run.ts`) |
| Comparar | caso a caso: gana, rompe, no medido, nuevo | hecho |
| Decidir | no rompe, no deja huecos, cabe en presupuesto y mejora | hecho |
| Aprobar | quién y canal de `env`; sin aprobador, espera; sin motivo, espera | hecho, **falla cerrada** |
| Sonda | comprobación ejecutable del camino | hecha: `scripts/verify-agents-gate.ts`, con control negativo, en el CI, **alcance local** |
| Desplegar | subir la versión aprobada | **no existe** |
| Observar y volver | medir en producción y restaurar | `previous` + `revert` escritos; medir en producción, no |

## 3. El camino real (esta rama)

`src/agents/self-improvement-run.ts`, `runSelfImprovementPass`, en este orden
obligatorio:

1. ejecuta el motor de verdad (`WorkflowEngine`) con un `audit` que recoge cada
   evento (`plan`, `tool_requested`, `tool_completed`, `approval_required`);
2. si un paso exige aprobación, se autoriza solo si hay aprobador configurado —
   sin él, el plan termina en `waiting_approval`;
3. exige medición: sin `measure`, o si la medición no trae ni un caso, la pasada
   termina `rejected` («sin medición no se completa»);
4. pasa lo medido por `gate`: regresión, hueco sin medir, techo de tokens,
   techo de gasto por pasada, techo del día o versión que no compite consigo misma
   terminan `rejected` con el motivo, antes de aprobar nada;
5. con mejora y presupuesto, busca aprobador en `env`:

| Configuración | Resultado |
|---|---|
| sin `AGENT_APPROVER_ID` o sin `AGENT_APPROVER_CHANNEL` | `waiting_approval` — no se aprueba sola |
| con aprobador y `AGENT_APPROVAL_REASON` de menos de 10 caracteres o vacío | `waiting_approval` |
| con aprobador y motivo | `promoted`, con `previous` para volver y el evento en el audit |

No hay aprobador por defecto, ni una identidad sacada del código, ni una
aprobación sin motivo. Y no hay firma: la «aprobación» es una variable de
entorno, no una persona que se haya autenticado contra este repo; eso es lo que
sigue faltando de la etapa E2.

## 4. La sonda, su control negativo y su alcance

```bash
npx --no-install tsx scripts/verify-agents-gate.ts
```

Comprueba la pasada buena (sin medición no completa, sin motivo no se aprueba,
con aprobador y motivo promueve con vuelta a `v1`, una regresión se rechaza) y un
control negativo en la misma ejecución: una mejora sin aprobador configurado y un
`approve` sobre una decisión que la puerta ya rechazó. Si el atajo hostil sale
aceptado, la sonda sale con 1. Códigos `0` / `1` / `2`, como `verify:prod`.

**Alcance: local.** No llama a Vercel, ni a Supabase, ni a producción, y lo dice
en cada pasada. Corre en el CI (paso `Agents gate (local)`) para que no sea un
script que nadie ejecuta. Además, el CI simula el atajo aceptado
(`--simular-atajo-aceptado`) y exige código 1: si la sonda devolviera 0, el paso
falla; así el rojo no se supone, se ve en la conclusión del paso. Lo que el log
del paso enseña es eso: camino bueno aceptado y atajo hostil rechazado. `verify:prod
--only=agentes` contra producción **no existe**: mientras no haya despliegue,
esto no puede dar un verde de producción y no lo finge.

## 5. Tests del camino completo

`src/agents/self-improvement-run.test.ts` llama al camino real (motor incluido),
no a un doble: sin medición, medición vacía, regresión, techo de tokens, mejora
sin aprobador, aprobador sin motivo, aprobador con motivo (y su evento en el
audit), paso que exige aprobación sin aprobador, motor que falla, y `env` a
medias.

## 6. Etapas

| Etapa | Estado | Comprobación |
|---|---|---|
| E2a · camino local + sonda local con control negativo | **hecho** | `npx --no-install tsx scripts/verify-agents-gate.ts` (pasada buena y atajo hostil a la vez) y el paso del CI, que exige código 1 con el atajo simulado |
| E2b · runner desplegado + `--only=agentes` contra producción | pendiente: no hay despliegue | una petición real devuelve `runId` y deja `tool_completed` en el registro |
| E3 · delegación durable (cola, `claim`/`finish`, latido) | pendiente | pgTAP: dos workers no cogen el mismo run; sin latido vuelve a la cola |
| E4 · RAG medido con pregunta de control | pendiente | la pregunta de control no recupera ningún pasaje |
| E5 · workflows con aprobación humana real | pendiente | aprobar/rechazar deja quién y cuándo; lo rechazado no se ejecutó |
| E6 · medición → créditos | pendiente | el gasto del mes cuadra con los recibos |

Sobre **tokenizar**: lo tokenizable de forma honesta es la contabilidad de uso
medida, no el modelo. Un token que represente cómputo exige aviso legal, límites
de emisión y una clave que nunca salga del servidor; nada de eso existe.

## 7. Límites

- Esto es una puerta, no una superinteligencia: no promete recursión infinita.
- No toca código en producción: versiones de skills y workflows.
- No sustituye a la revisión: la aprobación sigue siendo un paso humano, hoy
simulado por configuración.

## 8. Cómo comprobarlo

```bash
npx vitest run src/agents/self-improvement.test.ts src/agents/self-improvement-run.test.ts
npx --no-install tsx scripts/verify-agents-gate.ts
npm run typecheck
npm run lint
```
