# Las tres políticas CSP: qué permite cada una y por qué se queda la de #198

Registro de la decisión, para no reconstruirla en el próximo repaso. Se lee de
los propios ficheros, no de la memoria de una sesión: cada columna sale del
`vercel.json` del head de su rama.

| Rama | Head | Estado |
|---|---|---|
| `chore/csp-report-only-directivas` (#193) | `3eceac04` | abierta, `blocked` |
| `chore/csp-directivas-borrador` (#194) | `dec2460e` | abierta, **draft** |
| `feat/csp-colector-origen` (#198) | `cbf21be8` | abierta, `CLEAN`, checks en verde |

Ninguna de las tres está fusionada, y `main` no lleva ninguna de estas
cabeceras: lo único que hay en `main` de este asunto es este documento.

## Lo que las tres comparten

Las tres ramas salen de la misma cabecera **bloqueante**, que no cambian:

```
Content-Security-Policy: frame-ancestors 'self' https://alienflow.space
  https://www.alienflow.space; object-src 'none'; base-uri 'self';
  upgrade-insecure-requests
```

Lo que discuten es la segunda cabecera, `Content-Security-Policy-Report-Only`.
Sólo #198 la acompaña de un destino real de informes
(`report-uri /api/csp-report`, `report-to csp` y `Reporting-Endpoints`).

## Directivas que declara cada una

| Directiva | #193 | #194 | #198 |
|---|---|---|---|
| `default-src` | `'self' data: blob:` + hosts | `'self'` solo | `'self' 'unsafe-inline' data: blob:` + hosts |
| `script-src` | sí, **sin** `'unsafe-inline'`/`'unsafe-eval'` | sí, sin comodines | sí, **con** `'unsafe-inline'` y `'unsafe-eval'` |
| `style-src` | sí | sí | no (cae a `default-src`) |
| `font-src` | no (cae a `default-src`) | sí, con `data:` | sí |
| `img-src` | no | sí | no |
| `frame-src` | sí | sí, **solo** `'self'` + oauth.telegram.org | sí |
| `worker-src` | `'self' blob:` | `'self' blob:` | no |
| `connect-src` | sí | sí | sí |
| `object-src`, `base-uri`, `frame-ancestors`, `upgrade-insecure-requests` | no | **sí, dentro de la Report-Only** | no |
| Destino de informes | no | no | `report-uri` + `report-to` |

Las cuatro últimas directivas de #194 no tienen efecto en una cabecera
Report-Only (`frame-ancestors` y `upgrade-insecure-requests` no se observan) y
están duplicadas en la bloqueante: son ruido que engorda el fichero sin cambiar
lo que se reporta.

## Origen por origen, contra lo que la app carga de verdad

Orígenes tomados del código, no supuestos: `src/lib/youtube-iframe.ts` (script
API de YouTube), `src/components/dashboard/LiveStage.tsx` (reproductor),
`src/components/dashboard/SolarSystemTab.tsx` (NASA Eyes, Sentry, Valhovey),
`src/components/AAdsBanner.tsx` (iframe A-Ads) y `src/lib/web3/config.ts`
(`createAppKit` de Reown: web3modal, verify.walletconnect, fonts.reown, Coinbase
por wagmi).

| Origen y uso | Directiva | #193 | #194 | #198 |
|---|---|---|---|---|
| `www.youtube.com` (iframe API + reproductor) | `script-src` | ✅ | ✅ | ✅ |
| `www.youtube.com` (iframe) | `frame-src` | ✅ | ❌ | ✅ |
| `eyes.nasa.gov`, `sentry.artificialisabel.com`, `valhovey.github.io` (iframes del sistema solar) | `frame-src` | ✅ | ❌ | ✅ |
| `acceptable.a-ads.com` (banner) | `frame-src` | ✅ | ❌ | ✅ |
| `verify.walletconnect.com` (iframe de verificación) | `frame-src` | ❌ | ❌ | ✅ |
| `oauth.telegram.org` (login) | `frame-src` | ❌ | ✅ | ❌ |
| `telegram.org`, `unpkg.com`, `va.vercel-scripts.com` | `script-src` | ✅ | ✅ | ✅ |
| `'wasm-unsafe-eval'`, `blob:` (wasm del parser) | `script-src` | ✅ | ❌ | ✅ |
| Supabase (https y wss), CoinGecko, GDELT | `connect-src` | ✅ | ✅ | ✅ |
| WalletConnect `.com`/`.org` (https y wss), `*.vercel-insights.com`, `va.vercel-scripts.com` | `connect-src` | ✅ | ✅ | ✅ (desde `cbf21be8`) |
| `api.web3modal.com`, `api.web3modal.org` | `connect-src` | ❌ | ❌ | ✅ |
| `wss://www.walletlink.org`, `cca-lite.coinbase.com` | `connect-src` | ❌ | ❌ | ✅ |
| `fonts.googleapis.com`, `fonts.gstatic.com`, `fonts.cdnfonts.com` | `font-src` o `style-src` | ✅ | ✅ | ✅ |
| `fonts.reown.com` | `font-src` | ❌ | ❌ | ✅ |
| `'unsafe-inline'` para estilos en línea | `style-src` | ✅ | ✅ | ✅ (por `default-src`) |
| `data:`/`blob:` en fuentes e imágenes | `default-src`/`font-src` | ✅ (`data:` por `default-src`) | ✅ (`font-src data:`) | ✅ (`data:` por `default-src`) |

Ninguna de las tres es un superconjunto de las otras dos. Lo que decide la
elección no es el tamaño de la lista, sino qué reporta cada una sobre el código
que existe.

## Por qué se queda #198

1. **Es la única que no inventa violaciones.** Cubre los iframes que la app
   monta, el script API de YouTube y los seis orígenes que Reown usa para
   conectar cartera. #193 se queda corta en cuatro de ellos (`api.web3modal.com`,
   `api.web3modal.org`, `wss://www.walletlink.org`, `cca-lite.coinbase.com`,
   más `verify.walletconnect.com` y `fonts.reown.com`); #194 se queda corta en
   **todos** los iframes del producto.
2. **Es la única que recoge.** `report-uri` + `report-to` + `Reporting-Endpoints`
   apuntan a `/api/csp-report`; las otras dos no tienen destino, así que sus
   violaciones se quedan en la consola del que las provoca.
3. **No recorta permisos existentes.** `default-src` conserva `'unsafe-inline'`,
   `data:` y `blob:` y `script-src` conserva los dos comodines de ejecución: la
   política nueva sólo puede reportar, no romper. Endurecer `script-src` antes de
   tener los informes del colector es adivinar.
4. **Es un cambio pequeño y con checks.** #198 toca cinco ficheros y su commit
   `cbf21be8` pasó `build` (typecheck, build, unit tests, lint), `supabase pgTAP`,
   `Analyze (javascript-typescript)`, `CodeQL` y `Vercel`, con la PR en `CLEAN`.

### El fallo que se cerró en `cbf21be8`

Hasta ese commit, #198 declaraba `connect-src` y con ello **dejaba de cubrir por
esa directiva** los orígenes de WalletConnect (`.com` y `.org`, https y wss) y
los dos dominios de Vercel que #193 y #194 sí permitían: seguían pasando por
`default-src`, pero se habrían reportado como violaciones — la política decía
absorberlos y en la práctica los rompía. `cbf21be8` los añade con sus esquemas,
sin ampliar comodines más allá de los que ya estaban en `default-src` y sin
tocar ninguna otra directiva.

## Qué queda de las otras dos

- **#193** no se fusiona: su valor es el endurecimiento —`script-src` sin
  `'unsafe-inline'` ni `'unsafe-eval'`, `worker-src` propio—, y eso es el paso
  siguiente **cuando el colector diga qué se ejecuta en línea**. Queda como
  referencia de esa fase, no como política viva.
- **#194** no se fusiona y sigue en draft: es una hipótesis (`oauth.telegram.org`
  en `frame-src`, `font-src data:`). Si el colector reporta esos orígenes, entran
  en #198 con su porqué; si no, se quedan fuera. Meterlos ahora sería permitir
  sin evidencia.

## Orígenes que siguen fuera de la política viva

| Origen | Dónde está | Por qué sigue fuera |
|---|---|---|
| `https://oauth.telegram.org` | `frame-src` de #194 | Sin informe del colector que lo pida. |
| `font-src data:` | `font-src` de #194 | Sin evidencia de fuentes embebidas; si aparecen, se reportan. |
| `worker-src 'self' blob:` | #193 y #194 | Cae a `default-src`, que ya permite `'self'` y `blob:`: mismos permisos, sin reparto por directivas. |
| `style-src` e `img-src` como directivas propias | #193 y #194 | El permiso está cubierto por `default-src`; lo que no se traslada es la separación. |
| `script-src` sin `'unsafe-inline'`/`'unsafe-eval'` | #193 | Es el objetivo de la fase de endurecimiento, no de la de observación. |

## Cómo se comprueba esto sin clonar

```bash
# la cabecera viva de #198, por SHA (no por nombre de rama: la caché miente)
curl -s https://raw.githubusercontent.com/Alien69Flow/AiTor/cbf21be8/vercel.json
# las otras dos
curl -s https://raw.githubusercontent.com/Alien69Flow/AiTor/3eceac04/vercel.json
curl -s https://raw.githubusercontent.com/Alien69Flow/AiTor/dec2460e/vercel.json
```

Lectura de la cabecera de #198: directivas únicas (`default-src`, `script-src`,
`frame-src`, `connect-src`, `font-src`, `report-uri`, `report-to`), sin
duplicados y sin orígenes huérfanos — cada origen cae en una directiva
declarada. No hay test en `src` que congele la cabecera: la comprobación es esta
lectura y los checks de la PR.

## Registro

| Fecha | Cambio |
|---|---|
| 2026-12-02 | Este documento. Compara #193 (`3eceac04`), #194 (`dec2460e`) y #198 (`cbf21be8`) origen por origen y deja escrito que la política viva es la de #198, con WalletConnect y Vercel ya dentro de `connect-src`. |
