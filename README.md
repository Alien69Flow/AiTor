# 🔖 Ai Tor.v69

**Terminal de inteligencia en tiempo real** · Agentics WorkFlows · RAG · Neural Intelligence Core

<p align="center">
  <img src="https://raw.githubusercontent.com/Alien69Flow/Alien69Flow/main/Alien.gif" width="100" />
</p>

Ai Tor es el núcleo de **AlienFlowSpace DAO**: una terminal web con siete módulos —agentes, UAP, cosmos, globo táctico, mercados, juegos y sistema— más un bot de Telegram que responde con conocimiento curado y memoria de hilo.

> **El estado real de cada pieza está en [ROADMAP.md](ROADMAP.md).** Es la única fuente de verdad: si algo no está ✅ allí, no cuenta como hecho. Este README describe qué hay, dónde vive y qué no hay todavía.

- **Web:** <https://aitor.alienflow.space>
- **Frontend:** React 18 + TypeScript + Vite, una sola página con navegación por pestañas.
- **API:** funciones serverless en `api/` (Vercel, Node ≥ 20).
- **Agentes y workflows:** `backend/` — escritos y probados, sin proceso que los arranque (ROADMAP fases 9–14).
- **Bot:** webhook de Telegram contra la función `chat` de Supabase.

## 🧭 Los siete módulos

Cada módulo vive en `?tab=…`, así que un enlace profundo, una recarga o el botón «atrás» conservan dónde estabas.

| Módulo | `?tab=` | Qué hay dentro | Código |
|---|---|---|---|
| **Agents** | `agents` | Chat multi-modelo con selector de oráculo, barra lateral de agentes, bloques de razonamiento y herramientas MCP | `src/components/chat/` |
| **Alien** | `alien` | Monitor UAP: registro de anomalías de tres fuentes, filtros por severidad y muro de cámaras en directo | `src/components/dashboard/UFOMonitorTab.tsx` |
| **Cosmos** | `cosmos` | Explorador embebido con tres fuentes: NASA Eyes, Sentry y Valhovey | `src/components/dashboard/SolarSystemTab.tsx` |
| **Globe** | `globe` | Globo táctico en Cesium y globe.gl, con catálogo de capas por grupos, envolturas por altitud y esferas del sistema | `src/components/dashboard/GlobeDashboard.tsx`, `src/lib/globe-layers.ts` |
| **Markets** | `markets` | Ocho sub-pestañas: Alerts, Feed, Markets, Monitor, Movers, Portfolio, Predictions y Signals | `src/components/dashboard/MarketsSection.tsx` |
| **Games** | `games` | Quince juegos en navegador, reto diario reproducible, liga de temporada en servidor y GameFi del ecosistema | `src/components/games/GamesTab.tsx` |
| **System** | `system` | Centro de control: ecosistema, tesorería, consola de ejecución, acceso e identidad, niveles, NFT y dominios, arsenal e integraciones | `src/components/dashboard/SystemTab.tsx` |

### Agents — el chat y sus oráculos

- Un solo hilo con **selector de modelo** (`ModelSelector`), bloques de razonamiento plegables y botón de **herramientas MCP**.
- En el resto de módulos, un **dock flotante** mantiene la misma conversación a un toque: la conversación no se pierde al cambiar de pestaña.
- La **paleta de comandos** (`⌘K` / `Ctrl+K`) cambia de módulo y lanza acciones sin ratón.
- Lo que responde hoy en producción es la función `chat` de Supabase; los agentes de `backend/` son el diseño del enjambre (ver [Agentes](#-agentes-skills-y-orquestación)).

### Alien — monitor UAP

- **Tres fuentes** en una sola forma de registro: la tabla UAP del proyecto, los documentos oficiales de `war.gov/ufo` y el espejo abierto de NUFORC (dataset DataHerb). El encabezado dice cuántos registros aporta cada una.
- **Filtros** por severidad (todas, oficiales, confirmadas, en estudio, señales) y paginación del registro.
- **Cámaras en directo** por categorías, con contador de las que emiten ahora; las oficiales (NASA, USGS) van marcadas y las de terceros también. Ninguna cámara se descarga hasta que la abres.
- Si una fuente no responde, se muestran **registros de ejemplo marcados como tales**, no se hacen pasar por informes reales.
- El globo puede abrir una cámara concreta: `?tab=alien&cam=…`.

### Cosmos — sistema solar

- Tres visualizaciones externas en pestañas: **NASA Eyes** (sistema solar), **Sentry** (riesgo de impacto) y **Valhovey** (actividad solar).
- Si el sitio no permite incrustarse, la pestaña lo dice y ofrece abrirlo aparte en lugar de dejar un marco vacío.

### Globe — globo táctico

- Render en **Cesium** y **globe.gl**, con `VisualModeToggle` para cambiar de motor y `GlobeScaleHud` para la escala.
- **Catálogo de capas** agrupado por familias: atmósfera y meteo, biosfera y clima, espacio y cosmos, OSINT y riesgos, geopolítica y mercados. Cada capa declara su **fuente** y su **frescura**, y pide un nivel mínimo (`signal`, `node`, …):
  - NASA GIBS (MODIS, VIIRS, IMERG, SMAP, AIRS, CERES…), OpenWeatherMap, RainViewer, Open-Meteo y Open-Meteo Marine, NOAA SWPC y GOES, WhereTheISS.at, Space-Track, CoinGecko, UCDP/GDELT.
- **Envolturas por altitud** (troposfera → estratosfera → mesosfera → termosfera → exosfera) y **esferas del sistema** (biosfera, magnetosfera, cinturones de Van Allen, heliosfera). Cada envoltura dice qué mide la capa que la pinta; la mesosfera avisa de que no hay malla abierta para ella.
- **Tarjetas con fuente y hora**: mareas (`TidesCard`, Open-Meteo Marine) y el resto de capas costeras o meteorológicas. Sin dato, «sin cobertura»: nunca un cero disfrazado.

### Markets — mercados y señales

Ocho sub-pestañas, en orden alfabético por decisión del operador; cada una con su componente y sus conectores.

| Sub-pestaña | Componente |
|---|---|
| Alerts | `AlertsTab.tsx` |
| Feed | `FeedTab.tsx` |
| Markets | `MarketsTab.tsx` |
| Monitor | `MonitorTab.tsx` |
| Movers | `MoversTab.tsx` |
| Portfolio | `PortfolioTab.tsx` |
| Predictions | `PredictionsTab.tsx` |
| Signals | `SignalsTab.tsx` |

Criterio del proyecto (ROADMAP fase 13): cada panel declara su fuente y su frescura; ninguno inventa un número cuando la fuente calla.

### Games — arcade del ecosistema

- **Quince juegos** que corren enteros en el navegador; entre ellos Pulso orbital, Memoria de nodos, Reactor de pares y Veintiuna.
- **Reto del día** reproducible: el mismo reto para todo el mundo hasta medianoche UTC, con su fórmula de puntos publicada.
- **Liga de temporada** en servidor (`GET /api/league`, una fila por partida en Postgres) e historial local que funciona sin sesión.
- **GameFi**: ADEX (Play HUB), ACE (motor de los juegos), DAO (gobernanza y tesorería) y AlienTrip (experiencias), con las direcciones públicas de la tesorería.
- **Registro de miniapps**: cada módulo es un motor puro en `src/lib` más una ficha en `miniapps.ts`; la pestaña dice cuántas fichas hay jugables y cuántas sólo diseñadas.

### System — centro de control

- **Resumen de soberanía**: productos, DAOs de Aragon y dominios.
- **Ecosistema**: todos los productos con su host, operados desde aquí.
- **Tesorería on-chain** (`DaoTreasury`, Aragon en Polygon).
- **Ejecución**: consola de órdenes hacia los agentes de código.
- **Acceso e identidad**: redes sociales, wallet (Reown/Wagmi) o email y contraseña; niveles con su precio y lo que incluye.
- **NFT y dominios**, **arsenal** de repositorios con su estado de adopción y **tabla de integraciones** que dice, una por una, si está viva o qué variable le falta.
- **Telegram**: puente y aviso de llegada de mensajes.

## 🗺️ Rutas y navegación

| Ruta | Página |
|---|---|
| `/` | Terminal con los siete módulos |
| `/auth` | Acceso (social, wallet, email) |
| `/privacy` | Política de privacidad |
| `/terms` | Términos de uso |
| `/.lovable/oauth/consent` | Consentimiento OAuth (ruta real, no catch-all) |
| `*` | 404 |

- Barra superior con las siete secciones en escritorio; barra inferior con las siete en móvil.
- Enlaces profundos: `?tab=agents|alien|cosmos|globe|markets|games|system`.
- `SpaceBackground`, aviso de «sin conexión» (`OfflineNotice`) y *error boundary* por módulo, para que un fallo de un panel no tumbe la terminal.
- Los módulos pesados —UAP, cosmos, globo, mercados, sistema y juegos— se cargan bajo demanda con `lazyWithRetry`; el chat entra en el bundle inicial. Tras un despliegue, la pestaña abierta reintenta el chunk nuevo en vez de quedarse muerta hasta recargar a mano.

## 🤖 Agentes, skills y orquestación

**En el navegador** (`src/agents/`):

- **Registro de skills** (`registry.ts`): registrar dos veces la misma id es un error, no se resuelve en silencio.
- **Skill de proyecto** (`skills/project-knowledge.ts`) y **base de conocimiento** sobre los documentos reales del repositorio (`project-docs.ts`, `knowledge.ts`).
- **Sub-agente `researcher`**: no redacta de memoria; devuelve los pasajes recuperados con su cita `[fuente: archivo:línea-línea]`. Si no encuentra nada, devuelve vacío para que la skill lo diga en vez de inventar.
- **Orquestador** `runAgentWorkflow` y un CLI (`src/agents/cli.ts`) para preguntar contra el proyecto.

**En `backend/`** (diseño del enjambre, hoy sin proceso que lo arranque):

| Pieza | Papel |
|---|---|
| `supervisor.ts` | Enruta cada petición a la categoría correcta (física y RAG, DAO y mercados, tarea técnica, social, seguridad, chat) |
| `manus.ts`, `accio.ts`, `llm.ts` | Ejecutores y adaptadores de modelo |
| `marketAnalyzer.ts`, `tradingSignals.ts`, `portfolioManager.ts` | Señales, análisis y cartera |
| `securityAgent.ts` | `quickScan()` (npm audit) y `fullScan()`; compone informe, no abre issues |
| `socialMediaManager.ts` | Propuestas de contenido y cola de aprobación |
| `orchestrator.ts` | Une supervisor, agentes y herramientas |
| `runtime/` | `toolRegistry` (ninguna herramienta desconocida se ejecuta), `policyEngine` (riesgo alto bloqueado hasta aprobación), `workflowEngine` (plan, límite de pasos, timeout, idempotencia), `modelGateway` |

El runtime lo dice su propio README: esta primera versión **no ejecuta shell, no escribe repositorios y no publica en redes**; esos adaptadores van después, con sandbox, permisos mínimos y aprobación humana.

**Skills declarativas** en `.agents/skills/` (`security-auditor`, `social-media-manager`), con su descripción, permisos y límites.

Se incorporó una biblioteca curada de skills de ECC adaptadas a AiTor: desarrollo frontend/backend, APIs, RAG, seguridad, MCP, pruebas, revisión, investigación, contenido y más. El [catálogo de skills ECC](docs/skills-ecc-linux.md) resume su alcance y explica cómo usarlas en Linux sin confundirlas con un instalador de ECC.

## 📚 RAG y conocimiento curado

- `api/_shared/knowledge.ts`: sólo se inyecta lo que cae en el dominio (física 3-6-9, DAO, tokenómica) y el modelo recibe la orden de citarlo. Va como `context` del turno, no pegado al prompt.
- La sonda de conocimiento lanza también una **pregunta de control**, de fuera de dominio: ahí no puede salir ningún bloque. Es lo que impide que «recuperar algo» se confunda con «saber».
- `backend/rag/`: `knowledge.ts` y `marketKnowledge.ts` para el corpus de mercado.
- `src/agents/knowledge.ts`: recuperación con citas por línea sobre la documentación del repositorio.
- Regla del proyecto: si la pregunta cae fuera del corpus, no se recupera nada y se dice.

## 🔁 Workflows y automatizaciones

- **Bot de Telegram** (`api/telegram-webhook.ts`): chat con conocimiento curado, `/alerta` para avisos de precio, clasificación del fallo cuando algo se rompe (credencial, cuota, red, proveedor, tiempo agotado) y respuesta que nombra el extremo caído.
- **Memoria del hilo** (`api/_shared/thread-memory.ts`): tres capas —título, resumen y evidencia— en un hash por token, ventana de 8 mensajes, caducidad de 6 h y TTL de 30 días. Sin Upstash el bot funciona pero no recuerda, y la sonda lo dice en ⏭.
- **Deduplicación de entregas** (`api/update-dedupe.ts`): el `update_id` se reserva **antes** de procesar, en Redis (`SET … NX EX 600`) o en Postgres (`reserve_telegram_update()`), para que un reintento no duplique la respuesta.
- **Cron de alertas** (`api/cron/price-alerts.ts`, `17 9 * * *`), protegido por `CRON_SECRET`.
- **Guardia de producción** (`.github/workflows/guardia-produccion.yml`): cada lunes repite las comprobaciones de salud y conocimiento contra producción sin secretos; si una fase deja de cumplirse, se pone en rojo sola.
- **Workflows de agentes** (`backend/agents/runtime/workflowEngine.ts`) y cola de propuestas sociales (`backend/workflows/socialProposalQueue.ts`, en memoria): escritos, sin despliegue.

## 🌐 Superficie de API

| Endpoint | Para qué |
|---|---|
| `GET /api/health` | Salud de datos y upstreams. `?compact=1` es público; el detalle exige `x-api-key: OPERATOR_KEY`. Cuatro estados por dataset (OK, STALE, EMPTY, ERROR) y `UNCONFIGURED` cuando falta la caché |
| `POST /api/telegram-webhook` | Bot: chat, `/alerta`, memoria y dedupe. `?probe=1` es la sonda |
| `GET /api/cron/price-alerts` | Disparo del cron de avisos (401 sin secreto) |
| `GET /api/traffic` | Tráfico aéreo y marítimo, con ETag y 304 cuando hay caché |
| `GET /api/gdelt` | Conflictos y eventos OSINT |
| `GET /api/predictions` | Proxy de mercados de predicción |
| `GET /api/bitnodes` | Estado de nodos de Bitcoin |
| `GET /api/league` | Liga de la temporada de juegos |
| `GET /api/github` | Lectura de GitHub con lista blanca de repos |
| `/api/mcp` | Servidor MCP (herramientas para clientes MCP) |
| `POST /api/manus-callback` | Retorno de tareas de Manus |

## 🧱 Stack

- **UI:** React 18, TypeScript 5.9, Vite 6, Tailwind 3 con shadcn/Radix, TanStack Query 5, React Router 6, Recharts, `lucide-react`.
- **3D y mapas:** three 0.170 + react-three-fiber, `globe.gl`, Cesium, `satellite.js`.
- **Web3:** Wagmi + Reown AppKit, `viem`; tesorería de Aragon en Polygon.
- **Datos:** Supabase (Postgres, funciones edge) y Upstash Redis (o `KV_REST_API_*`) para caché, cuotas y memoria.
- **Pruebas:** Vitest + Testing Library (incluye `api/**`), pgTAP para la base de datos, CodeQL para el código.

## 🚀 Empezar

```bash
npm install
cp .env.example .env.local   # rellena sólo lo que uses
npm run dev
```

Sin caché compartida todo funciona, pero cada petición va a la fuente y `/api/health` responde `UNCONFIGURED`: es información, no un fallo.

| Script | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo (regenera el sitemap antes) |
| `npm run build` | Build de producción (sitemap + sincronización de NUFORC y war.gov) |
| `npm test` | Suite de Vitest |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc -b` |
| `npm run verify:prod` | Sonda de producción: memoria, cron, conocimiento, salud y webhook (`--only=…`, `--run-cron`, `--json`; sale 0 / 1 / 2) |
| `npm run verify:live` | Señales en vivo |
| `npm run verify:predictions` | Proxy de mercados de predicción |
| `npm run edge:check` / `edge:deploy` | Funciones edge de Supabase |
| `npm run deploy:all` / `deploy:verify` | Despliegue completo y su verificación |

**Variables principales** (todas en [`.env.example`](.env.example)): `UPSTASH_REDIS_REST_URL`/`_TOKEN` o `KV_REST_API_URL`/`_TOKEN`, `ALLOWED_ORIGINS`, `OPERATOR_KEY`, `GITHUB_TOKEN` y `GITHUB_REPO_ALLOWLIST`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `MANUS_API_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `PUBLIC_URL`.

## ✅ Cómo se comprueba que algo está hecho

- `npm run verify:prod` imprime una tabla con **Hecho** en `sí` / `parcial` / `no` / `sin verificar`, y nunca imprime claves. Sus códigos: `0` todo responde, `1` algún fallo, `2` nada falló pero algo quedó sin verificar.
- La **CI** exige tipos, build, tests y lint; **pgTAP** cubre la base de datos y **CodeQL** el código. Un merge con `build` en rojo no cuenta como fase hecha.
- La guardia semanal vuelve a comprobar salud y conocimiento contra producción sin secretos.
- El estado de cada fase se copia de la última pasada de la sonda, **nunca de memoria**: [ROADMAP.md](ROADMAP.md).

## 🚫 Lo que este README no afirma

Para que nadie tenga que adivinarlo leyendo entre líneas:

- **No hay suite automática de evaluación del prompt.** Los seis casos de comportamiento están escritos y especificados; llevarlos a pruebas que corran solas es el paso siguiente, no algo que exista hoy.
- **El enjambre de `backend/` no está desplegado.** Ni `package.json`, ni `vercel.json`, ni un Dockerfile lo arrancan; tampoco tiene comandos en el bot.
- **Publicación en redes y escaneos programados de seguridad:** adaptadores escritos, sin proceso que los dispare ni credenciales configuradas.
- **Monetización por créditos:** en diseño; los niveles y su precio están en la interfaz, el cobro automático no.
- **Ningún panel debe inventar un número.** El criterio es que, si la fuente calla, el panel quede vacío con aviso. Que el criterio exista no significa que todas las capas estén verificadas hoy: eso lo dice el roadmap, fase a fase.

## 📖 Documentación

| Fichero | Qué contiene |
|---|---|
| [ROADMAP.md](ROADMAP.md) | Única fuente de verdad del estado, con el comando que comprueba cada fase |
| [AGENTS.md](AGENTS.md) | Arquitectura de agentes, RAG y variables |
| [AUTOMATIONS.md](AUTOMATIONS.md) | Loops y automatizaciones, y qué está sin desplegar |
| [Skill.md](Skill.md) | Skills, auditoría de seguridad y su estado real |
| `.agents/skills/` | Skills declarativas |
| `backend/agents/runtime/README.md` | Principios del runtime de agentes |
| `docs/` | Guías puntuales (por ejemplo, el cron de alertas punta a punta) |

## 🤝 Contribuir

1. Una fase a la vez: rama, cambio, verificación, merge.
2. Cada fase nueva entra con su `--only` en `scripts/verify-production.mjs`. Si no se puede comprobar desde fuera, no es una fase, es una idea.
3. Los PR necesitan `build` y `supabase pgTAP` en verde; el estado no se escribe a mano.
4. Si falta una variable o un despliegue, se dice en la fase con los pasos exactos; no se maquilla de hecho.

## ⚖️ Licencia

Ver [LICENSE](LICENSE) y [NOTICE](NOTICE). Parte del código está portado de otros proyectos y conserva su licencia de origen — por ejemplo, `api/health.ts` declara `AGPL-3.0-only` y atribuye WorldMonitor.

---

### ⚡ «Si quieres encontrar los secretos del universo, piensa en energía, frecuencia y vibración.» — N. Tesla

«El universo no es sólo lo que ves, es lo que eres capaz de procesar.» — Alien69Flow
