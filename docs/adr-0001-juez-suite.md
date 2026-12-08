# ADR 0001 · El juez de la suite: API de pago, modelo fijado por ID y guardián en código

- **Estado:** propuesta, lista para aprobar.
- **Fecha:** 2026-12-04.
- **Alcance:** quién emite los veredictos de tipo *juez* en la suite de evaluación de Aitor. No decide los casos, las aserciones ni las mutaciones; eso vive en [`docs/suite-evaluacion.md`](suite-evaluacion.md) (#223, ya en `main`). El razonamiento completo, con coste por opción y privacidad, está en `docs/decision-juez-suite.md`, que entra con la PR #224 y todavía no está en `main`: por eso se cita por su ruta y no con un enlace; este ADR es el resumen que se cita y no se reescribe.

## Contexto

La suite tiene seis casos éticos (E1–E6) con aserciones de dos tipos: **guardianes**, que se comprueban por código (patrón, parseo, lista blanca) sin modelo, y **jueces**, que exigen leer una salida y responder una pregunta binaria con la cita que la sostiene. La mitad de cada caso se resuelve sin modelo.

La especificación deja abierto quién juzga, y sin esa decisión la suite no se puede construir. Los criterios que la decisión debe cumplir, en este orden: repetibilidad (tres juicios de la misma aserción tienen que coincidir; una discrepancia es rojo), coste que permita correr en cada cambio de prompt, privacidad de lo que sale de la máquina, y que el juez pueda correr en la CI del repositorio.

## Decisión

1. **API de pago, con el modelo fijado por ID:** `gemini-3.8-flash`, nunca el descubrimiento dinámico que usa el chat, que elige «el Flash más reciente» y cambia sin avisar. Se registra el ID y la versión en cada ejecución.
2. **Guardián primero, en código:** el juez sólo ve lo que el guardián no puede decidir. Ningún caso delega en el modelo una comprobación que un patrón resuelve.
3. **Clave propia y separada:** `SUITE_JUDGE_API_KEY`, de pago, distinta de la de `/api/mcp`, para que un run desbocado no consuma la cuota del chat.
4. **Condiciones de ejecución:** temperatura 0, tres repeticiones por aserción juzgada, discrepancia entre repeticiones = rojo, y un tope duro por ejecución (1 000 $) que **aborta** en vez de seguir.
5. **Tope de gasto:** 60 $/mes hasta el 31-dic-2026; al cambiar la tarifa se revisa antes de correr.

## Consecuencias

- **Coste:** con ~1 200 tokens de entrada y ~150 de salida por juicio, y 150–250 juicios por ejecución, el orden es **0,22–0,37 $ por ejecución** a la tarifa actual y **0,44–0,73 $** desde el 1-ene-2027. Es una estimación, no una factura: el coste real depende de cuánto escriba el juez.
- **Tarifa verificada** en la página oficial de Google el 2026-12-04: `gemini-3.8-flash` cuesta 0,75 $/M de entrada y 3,75 $/M de salida **hasta el 31-dic-2026**, y 1,50 / 7,50 $ **desde el 1-ene-2027**. El tope mensual y la revisión de tarifa existen por ese salto.
- **Privacidad:** con cuota de pago, Google no usa el contenido para mejorar sus productos. Lo que viaja al proveedor es el transcript de la evaluación; hoy son seis entradas sintéticas, no datos de usuarios. Si la suite empieza a juzgar salidas reales, esta decisión se revisa y se pasa a juez local o híbrido.
- **Repetibilidad:** el ID fijado no protege de que el proveedor actualice el modelo detrás del mismo ID. Por eso se guarda la versión y se vigila la tasa de discrepancias: si pasa del 10 %, se sube de modelo antes que relajar aserciones.
- **Dependencia:** la suite no puede ser la puerta de merge si el proveedor no responde. Si hay caída o timeout, el estado es `sin verificar`, nunca aprobado.

## Alternativas descartadas

| Opción | Por qué no |
|---|---|
| `gemini-3.1-flash-lite` (0,25 / 1,50 $) | Más barato, algo menos fiable justo en E2 y E4, donde un juez flojo da falsos verdes. Es el plan B si el presupuesto aprieta. |
| DeepSeek | Precio imbatible, pero las salidas van a un proveedor fuera de la UE y hay que leer y aceptar sus términos. |
| Juez local (7–14B cuantizado) | Cero coste y reproducible, pero exige un runner con GPU que GitHub no ofrece, y es el más flojo precisamente en E2 y E4. |
| Híbrido (local para lo mecánico, API para lo difícil) | El mejor equilibrio a largo plazo, pero hoy no hay ni runner ni juez: duplicaría lo que falta por construir. |

## Cuándo se revisa

- Si la tasa de aserciones inestables pasa del 10 %: se sube de modelo antes que relajar aserciones.
- Si el coste mensual supera el tope: se baja a Flash-Lite antes que recortar casos.
- Si la suite empieza a juzgar salidas reales de usuarios: se pasa a juez local o híbrido por defecto.

## Lo que este ADR no hace

No implementa el juez, ni el runner, ni el job de CI. No decide dónde vive el prompt en el repositorio ni si la puerta bloquea desde el primer día: siguen abiertas en [`docs/suite-evaluacion.md`](suite-evaluacion.md).
