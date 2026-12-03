# Edge Functions: referencia de configuración y cobertura

Acompaña a [edge-functions.md](edge-functions.md), que es el procedimiento. Aquí
están los secretos, el modelo de acceso, la deriva de configuración, la cobertura
de tráfico, lo pendiente de desplegar y las limitaciones.

## Secretos

Los valores no viven en el repositorio. Se cargan en el proyecto de funciones una
vez:

```bash
npx supabase secrets set --project-ref wkdtvrxavkhbifjtvvdw \
  FIRECRAWL_API_KEY=<clave> OPENWEATHER_API_KEY=<clave> OPENSKY_CLIENT_ID=<id> OPENSKY_CLIENT_SECRET=<secreto>
```

| Secreto | Funciones que lo usan | Sin él |
| --- | --- | --- |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | `ufo-feed`, `verify-crypto-payment`, `verify-dao-holdings`, `wallet-auth` | 500 al crear el cliente admin |
| `SUPABASE_ANON_KEY` | `github-proxy` | 500 al validar la sesión |
| `FIRECRAWL_API_KEY` | `firecrawl-search`, `firecrawl-osint`, `crypto-feed` (action `news`), `osint-aggregator`, `ufo-feed` | 500 "Firecrawl not configured" |
| `LOVABLE_API_KEY` | `chat` (proveedor por defecto) | 500 de configuración; `?health=1` lo marca como `missing` |
| `GROK_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY` | `chat` (modelos de cada proveedor) | 500 solo al elegir esos modelos; aparecen desactivados en el selector |
| `OPENWEATHER_API_KEY` | `openweather`, `weather-grid` | 500 / sin datos |
| `OPENSKY_CLIENT_ID`, `OPENSKY_CLIENT_SECRET` | `air-traffic` | Con ellos sube la cuota de OpenSky; sin ellos se sigue sirviendo por ADSB.lol, que no necesita clave |
| `VESSELFINDER_API_KEY` | `marine-traffic` | Sin clave se usa el AIS abierto de Digitraffic (Báltico), que tampoco necesita clave |
| `NASA_FIRMS_MAP_KEY` (o `FIRMS_MAP_KEY`) | `globe-feeds` (feed `fires`) | Capa de incendios vacía |
| `CESIUM_ION_TOKEN` (o `VITE_CESIUM_TOKEN`) | `cesium-tiles` | Tiles sin autenticar |
| `GITHUB_REPO_ALLOWLIST` | `github-proxy` | 403 en todo: la allowlist es obligatoria |
| `GITHUB_PAT` | `github-proxy` | Sólo afecta a las escrituras (500 «necesita el secreto»). Las lecturas van anónimas a la API pública y gastan la cuota por IP, no por token |
| `UFO_FEED_SECRET` | `ufo-feed` | 401 en todas las llamadas (es un cron) |
| `PAYOUT_WALLET_ADDRESS` | `_shared/uns.ts` | Sin fallback de cobro si el dominio Web3 no resuelve |

## Modelo de acceso

Ninguna función confía en el gateway para autorizar; cada una lleva su propio
control, y por eso **todas** están con `verify_jwt = false` en
`supabase/config.toml`:

- **Allowlist de origen + rate limit** (`_shared/guard.ts`): `air-traffic`,
  `cesium-tiles`, `firecrawl-search`, `globe-feeds`, `marine-traffic`,
  `openweather`, `osint-aggregator`, `weather-grid`, `web3-recipient`. Son
  proxies públicos de datos; la sesión no aporta nada y el origen sí limita el
  abuso.
- **Sesión de usuario** (validada dentro de la función con
  `admin.auth.getUser`): `github-proxy`, `verify-crypto-payment`,
  `verify-dao-holdings`.
- **Firma + sesión**: `wallet-auth` (firma el mensaje la wallet),
  `verify-dao-holdings` (firma + holdings NFT).
- **Secreto compartido**: `ufo-feed` (`UFO_FEED_SECRET`, lo llama un cron).

### Deriva de configuración

Una función **no declarada** en `config.toml` se despliega con `verify_jwt = true`
por defecto. Eso rompería `wallet-auth` (el login llega sin sesión todavía) y los
`verify-*`, que validan el token ellos mismos y necesitan que la petición llegue.
El 2026-10-20 faltaban siete declaraciones (`wallet-auth`,
`verify-crypto-payment`, `verify-dao-holdings`, `web3-recipient`, `globe-feeds`,
`firecrawl-osint`, `mcp`); se añadieron y `npm run edge:check` falla si vuelve a
ocurrir. `mcp` ya no existe: su servidor y su SDK se retiraron con el resto de la
integración de Lovable (ver `docs/lovable-supabase-migration.md`).

## Tráfico aéreo y marítimo: cobertura real

Ninguna de las dos funciones inventa ya tráfico. Hubo una etapa en la que
`air-traffic` respondía `generateMockFlights()` y `marine-traffic`
`generateMockShips()` cuando su upstream fallaba: con la clave de VesselFinder
sin configurar, el globo pintaba 40 barcos generados al azar en el Mediterráneo, y
OpenSky, que limita las llamadas anónimas a `/states/all`, hacía que casi todas
las peticiones aéreas acabaran en 50 vuelos inventados. Eso se ha eliminado de
las dos funciones: **cada fila viene de un receptor real** y, si ninguna fuente
responde, la respuesta lo dice con `unavailable: true` y la lista vacía.

Fuentes, en orden:

- **Aéreo** — OpenSky por caja (`/states/all`), con OAuth2
  cliente-credenciales si están `OPENSKY_CLIENT_ID` / `OPENSKY_CLIENT_SECRET`;
  si no responde, **ADSB.lol** (`/v2/point`), red comunitaria sin clave ni
  bloqueo por país. ADSB.lol se consulta por centro y radio, así que el área
  devuelta **cubre** la caja pedida sin coincidir exactamente con ella.
  ADSB.lol aporta además el tipo ICAO y la categoría de emisor ADS-B, que es lo
  que permite dibujar la silueta correcta de cada aeronave.
- **Marítimo** — VesselFinder si hay `VESSELFINDER_API_KEY`; si no, el AIS
  abierto de **Digitraffic** (Agencia de Transporte de Finlandia, CC BY 4.0), que
  no necesita clave y cubre el Báltico y la costa finlandesa. Esa limitación de
  cobertura se declara en el campo `coverage` en vez de disimularse.

Cuando ninguna fuente contesta, el pie del globo muestra `AÉREO SIN COBERTURA` /
`MARÍTIMO SIN COBERTURA` (antes `SIMULADO`, que describía un dato que ya no
existe). El monitor lo trata igual: `npm run edge:check -- --strict` avisa tanto
si una función antigua sigue respondiendo `mock: true` como si la nueva responde
`unavailable: true`.

## Pendiente de desplegar

Estos cambios están en `main` pero **no** están en producción hasta que se
ejecute `npm run edge:deploy` con un token:

- `air-traffic`: OAuth2 de OpenSky, se retira el generador de vuelos
  inventados, se añade ADSB.lol como respaldo sin clave y `destination` deja de
  mapear `state[3]` (un `time_position`, no una ruta) — ahora es `null`. Además,
  `latitude` y `longitude` dejan de estar cruzadas: `/states/all` devuelve la
  longitud en el índice 5 y la latitud en el 6, y leerlo al revés colocaba cada
  avión de OpenSky en el lado equivocado del planeta.
- `marine-traffic`: se retira el generador de barcos inventados y se añade el AIS
  abierto de Digitraffic como respaldo sin clave.

Mientras el despliegue esté pendiente, el cliente **descarta** las filas que
llegan con `mock: true`, así que una función antigua ya no puede pintar tráfico
inventado en el globo: la capa se ve vacía y marcada como sin cobertura. Cuando
se despliegue, esa marca desaparece sola.
- `crypto-signals`: una acción desconocida responde `400` con la lista de
  acciones válidas; antes devolvía `{}` con `200`, que se confundía con un feed
  vacío.
- `chat`: el informe `?health=1` y el registro de proveedores del que salen sus
  listas de modelos. Mientras la versión desplegada sea la anterior, un `GET`
  contesta `400 Invalid JSON`, así que `edge:check` marca `chat?health=1` como
  fallo y el selector muestra "claves sin verificar" (no desactiva nada).
- `mcp`: la carpeta se retiró del repositorio con el resto de la integración de
  Lovable, pero **la función sigue desplegada** y ya no aparece en `edge:check`.
  El inventario de funciones de más y el apagado seguro (tumba 410 → borrado)
  están en `docs/function-decommission-runbook.md`; a mano:
  `npx supabase functions delete mcp --project-ref wkdtvrxavkhbifjtvvdw`
  (requiere `SUPABASE_ACCESS_TOKEN` o un `supabase login`).
- `_shared/guard.ts`: allowlist sin hosts de Lovable. Afecta a las nueve funciones
  que usan `guardPublic`, así que **solo aplica al redesplegarlas**; hasta entonces
  producción sigue aceptando `*.lovable.app` como origen.

## Limitaciones de la verificación

- `npm run edge:check` prueba **producción**: si acabas de cambiar una función y
  no la has desplegado, el resultado es el de la versión anterior.
- Las funciones no se pueden compilar ni servir en local en este entorno: no hay
  `deno` ni `docker`, así que `supabase functions serve` no está disponible. La
  primera validación real de un cambio es el despliegue + `edge:check`.
- No hay tests unitarios de las funciones; la red de seguridad es el verificador.
- Los `429` del guard se reportan como aviso: repetir `edge:check` en menos de un
  minuto desde la misma IP puede agotar el límite de las funciones más
  restrictivas.
