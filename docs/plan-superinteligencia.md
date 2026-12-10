# Plan de superinteligencia: automejora recursiva y expansión de agentes

> **Estado: diseño, no implementación.** Este documento no cambia el estado de nada: la única fuente de verdad sigue siendo [ROADMAP.md](../ROADMAP.md), y ninguna de las etapas de aquí está hecha. Fija qué significa «superinteligencia» en este repositorio, en qué orden se construye y con qué límites.

## 1. Qué significa «superinteligencia» aquí

En ingeniería, no en filosofía. Un sistema es **auto-mejorable** cuando:

1. mide lo que hace (acierto, coste, latencia, citas);
2. propone cambios en sus propias piezas (prompts, skills, recuperación, política de herramientas);
3. los evalúa con el mismo arnés que evalúa a la versión que está en producción;
4. y solo promueve los que mejoran la medida sin romper los límites.

Lo demás —«superinteligencia»— es la aspiración: que ese bucle gane más de lo que cuesta y que la ganancia se sostenga ciclo tras ciclo. Este documento construye el bucle; no promete conciencia ni capacidad general.

Hoy no existe completa ninguna de las cuatro piezas: no hay telemetría persistente de ejecuciones, no hay proponente, el arnés está especificado en [suite-evaluacion.md](suite-evaluacion.md) (su plan vive en el PR #236) y no hay promotor.

## 2. Punto de partida real

| Pieza | Dónde vive | Estado |
|---|---|---|
| Runtime de herramientas | `backend/agents/runtime/toolRegistry.ts` | Escrito: valida entrada, impone timeout, deduplica por `idempotencyKey` y no ejecuta riesgo alto o crítico sin aprobación. **No desplegado.** |
| Motor de workflows | `backend/agents/runtime/workflowEngine.ts` | Escrito: plan de pasos con tope, puerta de aprobación por paso y auditoría por evento. **No desplegado.** |
| Política | `backend/agents/runtime/policyEngine.ts` | Tabla mínima de decisión por riesgo. |
| Gateway de modelo | `backend/agents/runtime/modelGateway.ts` | Esbozo, sin enrutado por coste ni caché. |
| Supervisor y agentes | `backend/agents/` | Escritos (supervisor, Manus, seguridad, social, mercado, cartera, señales). Ningún proceso los arranca: lo que responde es el webhook de Telegram contra la función `chat`. |
| Subagentes | `src/agents/subagents.ts` | Uno solo (`researcher`), síncrono, devuelve pasajes citados y vacío si no recupera. |
| Skills | `.agents/skills/*.md`, `src/agents/registry.ts` | Dos declarativas; el registro falla si se registra dos veces el mismo id. |
| RAG | `api/_shared/knowledge.ts`, `backend/rag/`, `src/agents/knowledge.ts` | Inyecta solo lo que cae en dominio y exige cita. Falta medir la recuperación. |
| Workflows de negocio | `backend/workflows/` | Loops sociales, cola de propuestas en un `Map` (no durable) y monetización en RAM. |
| Monetización | `backend/workflows/monetizationLoop.ts` | Niveles y créditos simulados en memoria; sin cuentas reales ni cobro. |
| Tokenización | Tesorería DAO en Polygon, perfiles NFT | Direcciones y redes sin verificar; el plan de monetización lo deja pendiente. |
| Evaluación | `docs/suite-evaluacion.md` + plan del arnés (PR #236) | Casos y variantes escritos; sin ejecutor. |

La regla no cambia: **un módulo escrito no es un módulo en producción**. `AGENTS.md` y `AUTOMATIONS.md` ya lo dicen y este plan lo respeta.

## 3. El bucle de automejora

```
Observar ──▶ Proponer ──▶ Evaluar ──▶ Decidir ──▶ Promover ──┐
    ▲                                                          │
    └──────────────────── siguiente ciclo ─────────────────────┘
```

- **Observar.** Cada ejecución deja filas con su coste, su resultado y sus citas. Sin esto, la mejora no es medible y el bucle es una opinión.
- **Proponer.** Un agente proponente redacta un cambio concreto y acotado (un prompt, una skill, un umbral de recuperación) junto con la hipótesis de qué métrica debe subir.
- **Evaluar.** El arnés corre las conversaciones y variantes que fija `docs/suite-evaluacion.md`; el juez puntúa y se guarda coste y puntuación.
- **Decidir.** Una persona ve el antes y el después y acepta o rechaza. No hay autoaprobación.
- **Promover.** Lo aceptado sale como PR; pasa por `build` y `supabase pgTAP` como cualquier otro cambio. Después vuelve a Observar.

**Invariantes del bucle (no configurables):**

1. El proponente no se evalúa a sí mismo: medir es del arnés y decidir es humano.
2. El bucle no escribe en `main` ni despliega; su única salida es un PR.
3. Si la puntuación no sube o el ciclo se pasa del presupuesto, el PR se cierra sin fusionar.
4. El coste del ciclo se registra con la misma vara que el de una conversación de usuario.

## 4. Delegación

**Hoy:** un subagente que recupera y cita, invocado de forma síncrona.

**Qué falta:** un registro con varios subagentes, encargos tipados (`DelegationTask` ya existe en `src/agents/types.ts`) con presupuesto y plazo, y reparto en paralelo con un tope de concurrencia. El supervisor de `backend/agents/supervisor.ts` decide la categoría; falta que decida un plan de encargos y agregue resultados con sus citas.

**Criterio de salida:** un test por subagente y uno de concurrencia (en `src/agents/`, que sí cubre la CI); una ejecución de ejemplo que resuelva dos encargos en paralelo sin pasarse del presupuesto y devuelva las citas de ambos.

## 5. Skills

**Hoy:** dos skills declarativas en `.agents/skills/` y un registro que rechaza ids duplicados.

**Qué falta:** que cada skill declare versión, herramientas permitidas, nivel de riesgo, presupuesto y criterio de aceptación; y que el runtime rechace la carga si pide una herramienta que el actor no tiene. Una skill no puede ampliar sus propios permisos.

**Criterio de salida:** cargar una skill que pide una herramienta no declarada falla con un error explícito, y `describe()` la lista con su versión.

## 6. RAG medido

**Hoy:** el corpus se inyecta solo si cae en dominio, la respuesta debe citar y hay una pregunta de control fuera de dominio que no puede salir con bloque.

**Qué falta:** un conjunto de preguntas con respuesta conocida, la métrica de recuperación (recall@k y precisión de la cita) y un umbral que viva en el fichero de la suite, no escondido en el código.

**Criterio de salida:** un comando imprime recall, precisión y porcentaje de respuestas con cita válida; bajar el umbral exige tocar la suite y justificarlo en el PR.

## 7. Workflows durables

**Hoy:** la cola de propuestas vive en un `Map` y se pierde al reiniciar; el motor de workflows no está desplegado.

**Qué falta:** cola y estados en Postgres (el proyecto ya usa Supabase y pgTAP), transiciones válidas, caducidad, reintentos con espera creciente y cola de fallidos. La idempotencia por hash ya está resuelta en `toolRegistry` y se reutiliza en vez de reinventarla.

**Criterio de salida:** matar el proceso a mitad de un workflow y reanudarlo no duplica efectos (misma clave, mismo resultado) y deja la traza de auditoría completa.

## 8. Escala y coste

**Hoy:** `modelGateway` es un esbozo; el rate-limit por actor existe en `api/_shared/rate-limit.ts`; la caché puede ir a Redis (`KV_REST_API_*`) como ya hace el resto de `api/_shared/`.

**Qué falta:** enrutado por coste y capacidad, caché por hash de prompt más contexto, y concurrencia limitada por actor. Escalar sin medir coste es solo gastar más rápido.

**Criterio de salida:** dos ejecuciones idénticas producen una sola llamada al modelo y el coste mediano por conversación baja respecto a la línea base anotada antes del cambio.

## 9. Rentabilización

**Hoy:** `MonetizationManager` guarda cuentas en RAM, con niveles y un coste fijo por ruta. Nada se cobra.

**Qué falta:** tabla de cuentas y libro de asientos (`credit_ledger`), y que el coste en créditos se derive del coste real medido, no de una tabla fija. El cobro llega después, cuando el libro cuadre; antes de eso, cobrar es cobrar a ciegas.

**Criterio de salida:** cada ejecución deja un asiento con coste real y saldo resultante, y el cierre del día cuadra con la suma de asientos.

## 10. Tokenización

**Qué se tokeniza:** acceso (colección o pase), dominios y la tesorería de la DAO en Polygon.

**Qué no se tokeniza:** deuda, expectativa de rendimiento ni nada que se pueda leer como inversión. Cada colección y cada tesorería que use el paywall necesita dirección y red verificadas; lo no verificado no se muestra. Antes de tocar contratos: revisión legal y de seguridad, y ningún contrato nuevo sin auditoría.

**Criterio de salida:** el paywall solo enseña colecciones y tesorerías cuya dirección y red están verificadas en configuración.

## 11. Automejora

El bucle de la sección 3 operando sobre las capas anteriores. El proponente solo puede tocar prompts, skills, umbrales de recuperación y política de enrutado; no toca el arnés, ni el juez, ni los guardarraíles, ni el presupuesto.

**Criterio de salida:** un ciclo completo produce un PR con la puntuación antes y después y el coste del ciclo; si la mejora no es positiva, el PR se cierra sin fusionar.

## 12. Orden de ejecución

| Etapa | Depende de | Entrega | Se cierra cuando |
|---|---|---|---|
| H1 Telemetría | — | Tablas de ejecuciones y eventos, coste por paso, sonda nueva en `npm run verify:prod` | Una ejecución deja coste no nulo y la sonda responde que sí |
| H2 Delegación (§4) | H1 | Registro multi-subagente, encargos con presupuesto y plazo | Tests por subagente y de concurrencia en verde |
| H3 Skills (§5) | H1, H2 | Skills versionadas con herramientas permitidas | Una skill con herramienta no permitida no carga |
| H4 RAG medido (§6) | H1 | Preguntas de control y métricas de recuperación | El comando publica recall, precisión y citas |
| H5 Workflows durables (§7) | H1 | Cola en Postgres, reintentos y fallidos | Reanudar no duplica efectos |
| H6 Escala y coste (§8) | H1, H5 | Enrutado por coste, caché y concurrencia por actor | Dos ejecuciones idénticas, una llamada |
| H7 Rentabilización (§9) | H1, H6 | Cuentas y libro de asientos | El cierre diario cuadra |
| H8 Tokenización (§10) | H7 y revisión legal | Acceso, dominios y tesorería verificados | El paywall solo muestra lo verificado |
| H9 Automejora (§11) | H1–H4 | Proponente, evaluador y promotor con presupuesto | Un ciclo con mejora positiva y PR revisado |

## 13. Guardarraíles

1. Ningún cambio llega a producción sin PR revisado y con `build` y `supabase pgTAP` en verde.
2. El bucle nunca se autoaprueba: la decisión es humana.
3. El bucle nunca despliega; desplegar es un acto del operador.
4. Presupuesto duro por ciclo y por mes; al agotarse, el bucle para y no se lo amplía solo. Los topes concretos los fija el ADR del juez (PR #235) y aquí no se repiten, para que no se desincronicen.
5. Las herramientas de riesgo alto o crítico siguen pidiendo aprobación explícita; el bucle no puede rebajar ese nivel.
6. Toda afirmación con cita; si la recuperación no encuentra nada, se dice.
7. El bucle no recibe credenciales nuevas: usa las del operador en lectura y nada más.
8. Los datos personales quedan fuera del corpus de automejora.
9. Una variable de entorno detiene el bucle sin necesidad de desplegar.
10. Cada paso deja registro de auditoría con su coste y su resultado.

## 14. Métricas

- Mejora de puntuación por ciclo aceptado (y cuántos se rechazan, con motivo).
- Coste por conversación: mediana y percentil 95.
- Porcentaje de encargos delegados resueltos sin intervención humana.
- Recall de recuperación y porcentaje de respuestas con cita válida.
- Margen: créditos cobrados frente a coste real medido.

## 15. Riesgos

| Riesgo | Mitigación |
|---|---|
| Optimizar la métrica equivocada | Varios jueces, preguntas de control y decisión humana: el bucle propone, no sentencia. |
| Coste descontrolado | Presupuesto por ciclo y por mes, con parada automática (guardarraíl 4). |
| Seguridad | Permisos mínimos, aprobación por riesgo y cero credenciales nuevas. |
| Deriva entre documentos y código | Cada etapa actualiza `ROADMAP.md` en el mismo PR; este documento no duplica su estado. |
| Dependencia de un proveedor | El gateway enruta por coste y capacidad, y el arnés mide, no supone. |
| Legal en tokenización | H8 no empieza sin revisión legal y de seguridad. |

## 16. Qué no hace este plan

- No promete conciencia ni capacidad general: define un bucle de mejora medible.
- No entrena modelos propios: se apoya en modelos externos a través del gateway.
- No modifica producción de forma autónoma ni despliega nada.
- No incluye cobro real hasta que el libro de asientos cuadre (H7).
- No resuelve la legalidad de tokens: la bloquea como puerta en H8.

## 17. Primer paso

H1, telemetría. No toca agentes, no arranca nada nuevo en producción y es lo único que vuelve medible todo lo demás. Sin coste real por ejecución, las etapas 6 a 9 no se pueden ni comprobar.

> El plan del arnés vive en el PR #236 (`docs/plan-arnes.md`). Cuando esté en `main`, la cita de este documento pasará a enlace relativo.
