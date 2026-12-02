# Orden de fusión por olas

Instantánea del **2026-12-01** sobre las 28 PRs abiertas contra `main`,
contrastadas una por una ese mismo día: las 28 siguen abiertas, ninguna
fusionada ni cerrada. Sirve para no reconstruir el orden en cada repaso: qué va
primero, qué espera a qué y por qué. Si una PR de esta lista se cierra o entra,
se borra su fila; el orden de las demás no cambia salvo que cambie el fichero
que comparten.

## Reglas de la ola

1. **Los checks requeridos no se relajan.** Cada ola entra con `build` y
   `supabase pgTAP` en verde **en el head que se fusiona**, no en el anterior.
2. **Una ola, un eje de ficheros.** Se agrupa por lo que se toca, no por tema:
   dos PRs que editan el mismo fichero van en la misma ola y en serie,
   rebasando la segunda sobre la primera.
3. **Los conflictos se resuelven rebasando, no editando la otra PR.** El
   conflicto de #188 y #193 es de fichero, no de intención: los dos editan
   `api/_shared/rate-limit.csp-report.test.ts`, y #188 toca además
   `api/csp-report.ts`.
4. **Migración y suite viajan juntas.** Una migración sin la aserción que la
   fija entra sin red; una aserción sin su migración no arranca. Van en la
   misma PR (es el caso de #205).
5. **Lo que no se puede comprobar desde fuera no entra en una ola.** Si no hay
   comando que lo ponga rojo, no es una fase (regla del `ROADMAP.md`).

## Ola 0 · Datos y `plan()`

Va primero porque cambia la base contra la que se ejecuta todo lo demás y
porque es lo único pendiente que toca `supabase/tests` y migraciones a la vez.

| PR | Qué toca | Depende de | Por qué aquí |
|---|---|---|---|
| #205 | `20261129120000_start_game_run_execute.sql` y `supabase/tests/record_game_run.sql` | Gate pgTAP ya en `main` (#169) | Sube el `plan()` de `record_game_run` en una aserción; el paso 3 del workflow absorbe el total nuevo sin tocar el YAML |
| #219 | `supabase/tests/record_csp_reports.sql` | La migración de CSP ya en `main` (#186 copiada en #169) | Sólo añade cobertura del solape de ventanas; no toca migraciones ni workflow |

`#205` y `#219` no comparten fichero: pueden ir en cualquier orden dentro de la
ola, pero las dos antes de la ola 1 para no rebasar dos veces la misma zona.

**Conflictos:** ninguno entre las dos ni fuera de `supabase/`; #205 está
`MERGEABLE` y #219 sólo añade un fichero de test nuevo.

**Valida:** `gh pr checks` verde en las dos, con `supabase pgTAP` ejecutando las
suites y el gate «Los plan() declarados cuadran con lo ejecutado» cuadrando el
total nuevo. Ninguna toca `ci.yml`, así que el YAML no se mueve.

## Ola 1 · CI y tipos

Es la ola que hace que las demás puedan demostrarse: tipos de `api/` completos,
nombres de tests exigidos y acciones al día. Todo lo que viene después se apoya
en `api/_shared/types.ts` y en `ci.yml`.

| PR | Qué toca | Depende de | Por qué aquí |
|---|---|---|---|
| #170 | `tsconfig.api.json`, `api/telegram-knowledge.test.ts` | — | Typecheck de todo `api/`, no de cinco ficheros elegidos a mano: sin esto, las PRs de `api/` se validan a medias |
| #211 | `ci.yml` | #170 | El paso de tests falla si vitest no nombra un fichero de `tests/` |
| #214 | `ci.yml`, `guardia-produccion.yml` | #211 | `checkout@v5` y `setup-node@v5`; comparte `ci.yml` con la anterior |
| #216 | `guardia-produccion.yml`, `scripts/verify-production.mjs` y su test | #214 | La sonda semanal gana el webhook (fase 8); el workflow es el que acaba de cambiar en #214 |
| #178 | `tests/workflows-guard.test.ts`, `tests/api/collected-by-vitest.test.ts` | #214, #216 | El guardián recorre **todos** los workflows: si entra antes, no ve los nuevos |
| #167 | `api/_shared/types.ts`, `api/_shared/rate-limit.ts`, `vercel.json`, `ci.yml` | — | `maxDuration` real e IP fiable en el rate limit; abre la serie de `types.ts` |
| #172 | `api/_shared/types.ts`, `supabase/functions/_shared/guard.ts`, `api/mcp.ts`, `ci.yml` | #167 | Una sola regla de IP para Vercel y edge functions; rebasa sobre #167 |
| #173 | `supabase/functions/_shared/guard.ts` y `guard.test.ts` | #172 | Guard sin bypass; mismo fichero que #172 |

**Conflictos:** `api/_shared/types.ts` lo escriben #167 y #172, y `ci.yml` lo
escriben #167, #211 y #214: dentro de la ola van en serie. Fuera de ella, #198
(ola 3) repite en `types.ts`, `ci.yml` y `tsconfig.api.json` de #170, así que la
ola 3 no empieza hasta que esta cierre.

**Valida:** `npm run typecheck && npm test && npm run lint` en el head de #173
(la última de la serie) y el check `build` en verde en `main` tras cada merge;
cada PR entra con su `gh pr checks` verde antes de rebasar la siguiente.

## Ola 2 · Webhook de Telegram

El eje es `api/telegram-webhook.ts` y `scripts/telegram-webhook.mjs`: ocho PRs
tocan uno de los dos, así que van en serie. Primero la que define el contrato
(secreto derivado), luego las que lo fijan con tests y las que sólo lo usan.

| PR | Qué toca | Depende de | Por qué aquí |
|---|---|---|---|
| #204 | `api/telegram-webhook.ts`, `.env.example`, `scripts/telegram-webhook.mjs`, `api/_shared/webhook-secret.ts` | Ola 1 (#170 para tipar `api/`) | El secreto se deriva del token del bot: una sola fuente, y el resto de la ola depende de ese contrato |
| #201 | `api/telegram-webhook.auth.test.ts` | #204 | Fija 401 con secreto y 500 sin token: el comportamiento que #204 define |
| #179 | `scripts/telegram-webhook.mjs` | #204 | Cabecera: un secreto presente pero inválido cuenta como ausente |
| #163 | `api/telegram-webhook.ts`, `api/health.ts` y sus tests (`health`, `chat-health.verdict`, `telegram-webhook.probe`) | #201, #204 | Una sola clasificación para health y la sonda del bot |
| #165 | `api/telegram-webhook.ts`, `tests/api/telegram-webhook.test.ts` | #163 | El indicador de escritura no puede tumbar el turno |
| #166 | `api/telegram-webhook.ts`, `supabase/functions/chat/index.ts`, `supabase/functions/_shared/chat-routing.ts` y `ai-providers.ts` | #165 | Una foto no se manda a un modelo que no la ve |
| #195 | `scripts/telegram-webhook-doctor.mjs` | #204 | Doctor que dice por qué el bot está mudo |
| #202 | `.github/workflows/webhook-mudo.yml`, `scripts/webhook-mudo.mjs` | #195, #214 | Un bot mudo abre un issue en la primera hora; usa el doctor y las acciones v5 |

Cerrar la ola aquí deja el webhook firmado (#204, #201), diagnosticable (#195,
#202) y con la sonda semanal mirándolo (#216, ola 1): eso es la fase 8 del
roadmap con un comando que la demuestra, no con una promesa.

**Conflictos:** cinco PRs escriben `api/telegram-webhook.ts` (#204, #163, #165,
#166 y los tests de #201) y dos editan `scripts/telegram-webhook.mjs` (#204,
#179); `api/telegram-webhook.probe.test.ts` lo tocan #204, #163 y #166, así que
los dos últimos van después de #204 por ese fichero y no sólo por el contrato.

**Valida:** `npx vitest run tests/api/telegram-webhook.test.ts
api/telegram-webhook.auth.test.ts tests/api/telegram-alerts.test.ts
tests/api/telegram-retry.test.ts` y `gh pr checks` verde en #202 (la última)
antes de abrir la ola 3.

## Ola 3 · CSP

El eje es `api/csp-report.ts`, `api/_shared/rate-limit.ts`,
`api/_shared/rate-limit.csp-report.test.ts` y `vercel.json`. Hay dos PRs en
conflicto (#188, #193) y una en borrador que duplica la política (#194): la ola
las ordena para que el conflicto se resuelva **una vez**.

| PR | Qué toca | Depende de | Por qué aquí |
|---|---|---|---|
| #198 | `api/csp-report.ts`, `api/_shared/types.ts`, `api/_shared/rate-limit.ts`, `vercel.json`, `ci.yml`, `tsconfig.api.json`, `package.json` | Ola 1 (#167, #172; `tsconfig.api.json` es de #170) | Colector con clave por origen bloqueado; toca los ejes de las dos olas anteriores |
| #188 | `api/csp-report.ts`, `api/csp-report.test.ts`, `api/_shared/rate-limit.csp-report.test.ts` | #198 | Marca y separa informes de documentos ajenos. Hoy está en `CONFLICTING`: rebasa sobre #198 |
| #193 **o** #194 | `api/_shared/rate-limit.csp-report.test.ts` y `vercel.json` (#193) · `vercel.json` (#194) | #198 | Los dos son la política final; entra **uno**. #193 está en `CONFLICTING`, #194 en borrador y con directivas separadas: si #194 se queda, #193 se cierra |
| #187 | `tests/csp-headers.test.ts` | #193 o #194 | Congela las cabeceras de `vercel.json`: después de la política, nunca antes |
| #191 | `tests/guards/index-html-guard.test.ts` | — | Guardián contra scripts inline ejecutables en `index.html`; independiente del resto |
| #186 | `supabase/migrations/20261127150000_csp_reports_daily.sql`, `scripts/csp-agregador.mjs` y su test | Ola 0 | Tabla agregada y agregador. La migración ya está en `main` (llegó con #169); la PR queda por el script |
| #206 | `.github/workflows/csp-agregado.yml`, `scripts/csp-agregador.mjs` y su test | #186 | El cron cada hora cerrada ejecuta el agregador de #186; hoy está `MERGEABLE` esperando eso |
| #185 | `.github/workflows/csp-canario.yml` (y `csp-sin-informes.yml`), `scripts/csp-canario.mjs` | #206 | Canario de cero informes: sólo tiene sentido cuando el agregado corre por cron |

**Conflictos:** #188 y #193 chocan en
`api/_shared/rate-limit.csp-report.test.ts`; #193 y #194, en `vercel.json`: tres
PRs, dos ficheros, una sola resolución. #186 y #206 comparten
`scripts/csp-agregador.mjs` y su test, así que van en serie.

**Valida:** `npx vitest run tests/csp-headers.test.ts
tests/guards/index-html-guard.test.ts api/csp-report.test.ts` y `gh pr checks`
verde en #185 (la última) antes de abrir la ola 4.

## Ola 4 · UI

| PR | Qué toca | Depende de | Por qué aquí |
|---|---|---|---|
| #215 | 12 ficheros de `src/components/ui/` (`badge`, `toggle`, `navigation-menu`, `button` y sus `*-variants.ts`) | Nada de las olas anteriores | Refactor de constantes `cva`. Va al final para no rebasar sobre nada y porque el build ya lo cubre |

**Conflictos:** ninguno: los doce ficheros son nuevos o exclusivos de
`src/components/ui/`.

**Valida:** `npm run build && npm run lint` en el head de #215; esos componentes
no tienen test propio, el build es la red.

## Conflictos conocidos

- **#188 y #193** están en `CONFLICTING` con `main`: los dos editan
  `api/_shared/rate-limit.csp-report.test.ts` (y #188, además,
  `api/csp-report.ts`). No se arreglan editando la otra PR; se rebasa en el orden
  de la ola 3.
- **#194** es borrador y duplica la política de #193: entra una, la otra se
  cierra. Mantener las dos abiertas garantiza un tercer conflicto en `vercel.json`.
- **`vercel.json`** lo tocan #167, #193 o #194, y #198: por eso #167 va en la
  ola 1, #198 abre la 3 y #187 congela las cabeceras al final de la 3.
- **`api/_shared/types.ts`** lo tocan #167, #172 y #198: por eso están en olas
  distintas pero en serie.
- **`api/telegram-webhook.ts`** lo tocan #163, #165, #166, #201 y #204: la ola 2
  es el único orden que evita rebasar cinco veces el mismo fichero.

## Cómo se comprueba una ola

```bash
gh pr checks <número>          # build y supabase pgTAP en el head, no en main
```

Una ola está cerrada cuando todas sus PRs están fusionadas y `main` conserva
`build` y `supabase pgTAP` en verde en el último commit. Si una PR de la ola
aparece en rojo, no se adelanta la siguiente: se arregla o se saca de la ola.

## Fuera de este orden

- **#169** ya está fusionada: es el gate que hace posible el resto.
- **#176** (migraciones de `fix/supabase-migraciones`) está **cerrada sin
  fusionar**: no cuenta como pendiente ni entra en la ola 0.
- Nada de esta lista toca `supabase/tests/` fuera de #205 y #219, ni el `exit 1`
  ni el `::notice` de `.github/workflows/pgtap.yml`.
