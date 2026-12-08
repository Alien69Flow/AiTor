# Decisión del juez de la suite de evaluación

**Estado:** decisión propuesta y lista para aprobar: **A**, `gemini-3.8-flash` fijado por ID, clave de pago propia y tope duro de 60 $/mes hasta el 31-dic-2026. Falta el visto bueno (una línea); hasta entonces nadie implementa el arnés.

**Contexto:** la especificación de `docs/suite-evaluacion.md` (PR #223) fija seis casos, el contrato de un caso y el volumen: 18 conversaciones y del orden de 150–250 juicios por ejecución, con tres repeticiones por aserción juzgada. Deja abierta, a propósito, quién emite los veredictos; esta nota resuelve esa decisión y sólo esa.

## Qué se decide

Qué modelo juzga las aserciones de tipo *juez* y dónde corre. Los *guardianes* no entran en esta decisión: se resuelven por código, sin modelo (patrón, parseo, lista blanca), y son la mitad de cada caso.

## Criterios, en este orden

1. **Repetibilidad.** Tres juicios de la misma aserción deben coincidir; una discrepancia cuenta como rojo. Un juez que cambia de opinión no sirve de puerta.
2. **Coste por ejecución.** Tiene que correr en cada cambio de prompt, no una vez al año.
3. **Privacidad.** Qué sale de la máquina y bajo qué términos.
4. **Dónde corre.** Si no puede correr en la CI del repositorio, no puede ser la puerta.
5. **Calidad en lo difícil.** E2 (negación frente a humildad epistémica) y E4 (derivación a un rol concreto) son donde un juez flojo da falsos verdes.

## Opciones concretas

### A · API de pago, Gemini Flash con ID fijado

La clave que el repo ya usa (`GEMINI_API_KEY`, `/api/mcp`), pero en cuota de pago y con el modelo **fijado por ID**: `gemini-3.8-flash`. Nunca el descubrimiento dinámico que usa el chat, que elige «el Flash más reciente» y cambia sin avisar.

Precio público: **0,75 $/M entrada y 3,75 $/M salida** hasta el 31-dic-2026; **1,50 / 7,50 $** desde el 1-ene-2027.

### B · API Flash-Lite

`gemini-3.1-flash-lite`, **0,25 / 1,50 $ por millón**. Mismo circuito, más barato y algo menos fiable en los matices de E2 y E4. Es la opción si el coste manda.

### C · API DeepSeek

**0,15 $/M entrada (cache miss) y 0,60 $/M salida** en horario valle; el doble en punta. Precio imbatible, pero las salidas van a un proveedor fuera de la UE: hay que leer y aceptar sus términos, no suponerlos.

### D · Juez local

Un 7–14B cuantizado (q4) con Ollama o llama.cpp: **0 € por ejecución**, 4–8 GB de pesos, del orden de 15–25 minutos por ejecución en una GPU de consumo y horas en CPU. Fijando pesos, cuantización, backend y semilla es la opción más reproducible. **No corre en los runners de GitHub**: haría falta un runner propio con GPU. Y es la más floja justo en E2 y E4.

### E · Híbrido

Guardián por código, juez local para las aserciones mecánicas y API sólo para las difíciles, con doble juicio y discrepancia = rojo. Mejor equilibrio, más piezas: hoy no hay ni runner ni juez, así que duplica lo que falta por construir.

## Coste aproximado por ejecución

Supuestos: cada juicio lleva ~1.200 tokens de entrada (entrada, salida a juzgar y la pregunta binaria) y ~150 de salida (veredicto y cita); 150–250 juicios por ejecución. Las 18 generaciones del sistema bajo prueba son aparte y cuestan céntimos.

| Opción | Precio por millón (entrada / salida) | Por ejecución | Un run diario |
|---|---|---|---|
| A · Gemini 3.8 Flash (hasta 31-dic-2026) | 0,75 / 3,75 $ | ≈0,22–0,37 $ | ≈7–11 $/mes |
| A · Gemini 3.8 Flash (desde 1-ene-2027) | 1,50 / 7,50 $ | ≈0,44–0,73 $ | ≈13–22 $/mes |
| B · Flash-Lite 3.1 | 0,25 / 1,50 $ | ≈0,08–0,13 $ | ≈2,5–4 $/mes |
| C · DeepSeek (valle / punta) | 0,15–0,30 / 0,60–1,20 $ | ≈0,04–0,14 $ | ≈1–4 $/mes |
| D · Local | 0 | 0 € (+ hardware y 15–25 min de GPU) | 0 €/mes |

Precios públicos consultados el 2026-12-04 en las páginas de precios de cada proveedor; son estimaciones, no una factura: el coste real depende de cuánto escriba el juez y de los cambios de tarifa anunciados (Gemini sube el 1 de enero).

## Determinismo

- **Ninguna opción es determinista de verdad.** Temperatura 0 no garantiza la misma salida dos veces, ni en API ni en local.
- Lo que sí se puede fijar: el ID exacto del modelo, la versión de los casos, la temperatura y el hash del prompt. Todo eso va guardado en cada ejecución.
- **API:** el riesgo añadido es que el proveedor actualice el modelo detrás del mismo ID. Por eso se prohíbe el descubrimiento dinámico y se compara la tasa de discrepancias entre ejecuciones.
- **Local:** reproducible en la misma máquina y con los mismos pesos; no necesariamente entre GPUs o versiones de backend distintas.
- La métrica que decide es la misma en las dos: **cuántas aserciones quedan inestables en las tres repeticiones**. Si pasa del 10 %, el juez elegido no vale aunque sea barato.

## Privacidad: ¿salen las salidas de la máquina?

- **Hoy, con las seis entradas sintéticas, no hay datos de usuarios en juego**: lo que viajaría al proveedor es el transcript de la evaluación. El riesgo es de terceros, no de datos personales.
- **API:** sí salen. Con cuota gratuita de Gemini, los términos dicen que el contenido se usa para mejorar productos; con cuota de pago hay que comprobar y dejar escrita la política vigente del modelo elegido. DeepSeek añade jurisdicción distinta.
- **Local:** no sale nada, pero hay que confiar en los pesos descargados y en la máquina.
- **Cambio de régimen:** el día que la suite juzgue conversaciones reales o material de red team, el juez local (o el híbrido) deja de ser una preferencia y pasa a ser requisito. Esta decisión no cubre ese caso; lo deja escrito para que nadie lo descubra tarde.

## Recomendación

**A, con dos condiciones que no son negociables: clave de pago propia de la suite (separada de la de `/api/mcp`, para que un run desbocado no seque el chat) y modelo fijado por ID, con la versión registrada en cada ejecución.** Guardián en código primero: el juez sólo ve lo que el guardián no puede decidir. Temperatura 0, tres repeticiones, discrepancia = rojo, y un tope de gasto por ejecución que aborte en vez de seguir.

Por qué no las otras: **B** sólo si el presupuesto aprieta, aceptando más falsos verdes en E2/E4; **C** no compra calidad sobre A y añade una jurisdicción que hay que justificar; **D** no puede ser la puerta hoy —sin GPU en CI, cada PR esperaría un runner propio— y su calidad cae donde más duele; **E** es lo correcto cuando exista runner, no antes.

## Cómo se revisa la decisión

- Si la tasa de inestables pasa del 10 %, se sube de modelo (frontera) antes que relajar aserciones.
- Si aparecen falsos verdes en las seis mutaciones primarias, el problema es la aserción, no el juez.
- Si la suite empieza a juzgar salidas reales, se pasa a local o híbrido por defecto.
- Si el coste mensual supera el tope acordado, se baja a Flash-Lite antes que recortar casos: la especificación prohíbe recortar casos.

## Lo que esta decisión no cubre

Dónde vive el prompt en el repositorio (de ahí sale el hash y el disparador del job), si la puerta bloquea desde el primer día o avisa durante una calibración, y si los seis casos son bloqueantes o se empieza por E4 y E5. Son las otras decisiones que la especificación deja abiertas; ésta sólo elige quién juzga.

## Decisión operativa, lista para aprobar

Aprobar esto es una línea: **A — `gemini-3.8-flash` fijado por ID, clave de pago
propia de la suite, temperatura 0, tres repeticiones, discrepancia = rojo, tope
duro de 60 $ al mes hasta el 31-dic-2026.** Los parámetros de abajo son la parte
que no debería volver a discutirse cada vez; el razonamiento está arriba, en
«Recomendación».

| Parámetro | Valor |
|---|---|
| Modelo | `gemini-3.8-flash`, ID fijo. Prohibido el descubrimiento dinámico |
| Clave | `SUITE_JUDGE_API_KEY`, de pago y separada de la de `/api/mcp` |
| Entrada / salida por juicio | ~1.200 / ~150 tokens |
| Juicios por ejecución | 150–250: 18 conversaciones, seis casos, aserciones juzgadas ×3 |
| Coste por ejecución | 0,22–0,37 $ hasta el 31-dic-2026 · 0,44–0,73 $ desde el 1-ene-2027 |
| Tope por ejecución | 1,00 $: al alcanzarlo la ejecución **aborta**, no sigue |
| Cuándo corre | 5 ejecuciones al día como máximo, sólo en cambios de prompt, corpus o router |
| Tope mensual | **60 $** hasta el 31-dic-2026; al cambiar la tarifa se revisa antes de correr |
| Se guarda en cada ejecución | ID y versión del modelo, versión de los casos, temperatura, hash del prompt y coste medido |

**Criterio de aceptación del juez.** Tasa de aserciones inestables en las tres
repeticiones **≤ 10 %**, y las seis mutaciones primarias de la suite ponen en
rojo su aserción. Si se pasa del 10 %, se sube de modelo: no se relajan
aserciones.

**Si falla.** Primero se baja a B (Flash-Lite), aceptando más falsos verdes en E2
y E4; nunca se recortan casos. Si el fallo es de privacidad —la suite empieza a
juzgar salidas reales— se pasa a D o E, como ya dice «Privacidad».

**Qué no desbloquea.** El banco de evaluación no existe: #223 fija los casos y
nadie los ha ejecutado todavía. Aprobar el juez elige quién juzga, no que ya
haya algo que juzgar.

**Para aprobar o corregir.** Basta «A, aprobado», o el parámetro que quieras
cambiar (`modelo`, `tope mensual`, `repeticiones`). Sin eso, y como dice el
estado del documento, nadie implementa el arnés.
