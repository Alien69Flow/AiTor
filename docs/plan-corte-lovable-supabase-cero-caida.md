# Plan de corte Lovable → Supabase propio sin caída (30 dic 2026)

Estado: PREPARACIÓN LOCAL. Nada desplegado, nada revocado, ningún valor de secreto en este documento ni en el chat. Producción sigue apuntando al proyecto heredado `wkdt…` hasta que el proyecto propio `pnyi…` responda verde en paralelo.

## Principio que evita la caída

No se da de baja ninguna clave vieja antes de que la nueva funcione en destino. El orden es siempre: crear clave nueva en el proveedor → pegarla directamente en el Supabase propio o en Vercel por panel seguro → desplegar en paralelo → verificar → cambiar referencias → observar → revocar la vieja. Si algo falla antes del cambio de referencias, AiTor ni se entera porque producción sigue en el proyecto heredado. Si falla después, el rollback es devolver las variables de Vercel al proyecto heredado, que sigue vivo durante la ventana de observación.

Única excepción: las dos claves expuestas en chats de Bolt (OpenAI y Google). Esas se revocan ya, en ese orden, porque están expuestas; las nuevas nacen directamente en destino y nunca pasan por Bolt, Lovable ni el chat. Revisar consumo desde el 14 dic 2026.

## Qué ya está preparado en local (rama PR 252)

- Chat sin gateway de Lovable: Gemini directo con `GEMINI_API_KEY` como proveedor por defecto y OpenAI directo con `OPENAI_API_KEY`; xAI, Anthropic y DeepSeek ya eran directos. `LOVABLE_API_KEY` ya no aparece en el código.
- Globo: el arco Teherán–Londres ya no se descarta por índice 0.
- Operador Muse: comparación de clave con scrypt en tiempo constante, sin debilitar seguridad.
- OpenWeather: caché en memoria de 10 minutos por punto redondeado, deduplicación de llamadas en vuelo y caché de rejilla completa (una rejilla son 49 llamadas; el límite gratuito es 60/min). Cabeceras `s-maxage` y `stale-while-revalidate`.
- Despliegue paralelo al proyecto propio sin tocar producción: `npm run edge:deploy:own` despliega las 21 Edge Functions en `pnyi…` y `npm run edge:check:own` las verifica allí. Los comandos y referencias de producción siguen en `wkdt…` hasta el corte.

## Inventario a recrear en destino (solo nombres)

Edge Functions (21, código entero en el repo): air-traffic, cesium-tiles, chat, chat-thread, crypto-feed, crypto-price, crypto-signals, firecrawl-osint, firecrawl-search, github-proxy, globe-feeds, marine-traffic, noaa-space-weather, openweather, osint-aggregator, ufo-feed, verify-crypto-payment, verify-dao-holdings, wallet-auth, weather-grid, web3-recipient.

Secrets de funciones a crear nuevos en el Supabase propio: GEMINI_API_KEY, OPENAI_API_KEY, GROK_API_KEY, ANTHROPIC_API_KEY, DEEPSEEK_API_KEY, FIRECRAWL_API_KEY, OPENWEATHER_API_KEY, OPENSKY_CLIENT_ID, OPENSKY_CLIENT_SECRET, VESSELFINDER_API_KEY, NASA_FIRMS_MAP_KEY, CESIUM_ION_TOKEN, GITHUB_PAT, GITHUB_REPO_ALLOWLIST, UFO_FEED_SECRET, PAYOUT_WALLET_ADDRESS. Los `SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY` los inyecta Supabase en cada proyecto: no se copian del heredado.

Variables de Vercel a revisar en el corte: GEMINI_API_KEY (MCP), MANUS_API_KEY y MANUS_WEBHOOK_SECRET, MUSE_OPERATOR_KEY, variables de Telegram Stars y ElevenLabs, y el par `VITE_DATA_SUPABASE_URL` / `VITE_DATA_SUPABASE_PUBLISHABLE_KEY` que pasará al proyecto propio solo en el paso de cambio.

## Orden de corte (con OK exacto de Aitor para ejecutar)

1. Revocar ya las dos claves expuestas de Bolt y revisar consumo. Crear claves nuevas de cada proveedor sin revocar todavía las que usa producción.
2. Pegar cada clave nueva directamente en el Supabase propio (Edge Functions → Secrets) o en Vercel, según la tabla. Nada por chat, GitHub ni Lovable.
3. Exportar y comprobar copia de base de datos y storage del proyecto heredado antes de borrar nada. Confirmar que la función retirada `secrets-diag` no existe en producción.
4. Aplicar migraciones en el proyecto propio (operador Muse y Telegram Stars incluidas) y desplegar en paralelo: `npm run edge:deploy:own`.
5. Verificar en paralelo sin tráfico real: `npm run edge:check:own`, salud del chat con sonda, MCP, webhook de Telegram en modo prueba, Manus con una tarea real, Stars con compra y reembolso de prueba, operador fail-closed y autenticado.
6. Solo con todo verde: cambiar en Vercel `VITE_DATA_SUPABASE_*` y `SUPABASE_URL` del webhook al proyecto propio, desplegar y verificar producción (chat, globo, login Google, bot).
7. Ventana de observación con el proyecto heredado vivo como rollback inmediato: si algo cae, se devuelven las variables y se redespliega.
8. Con producción estable en el proyecto propio: revocar las claves viejas proveedor a proveedor, desconectar Lovable del repo o quitarle push a `main`, y retirar Lovable Cloud días después con la copia comprobada.

## Qué hace cada uno

- Muse: preparación local, verificación, despliegue paralelo y cambio de referencias solo con OK exacto; nunca ve valores de secretos.
- Aitor: revocar claves expuestas, crear claves nuevas y pegarlas en los paneles seguros de Supabase propio y Vercel, registrar callback de Manus y dar el OK exacto al corte.
- Freebuff: sigue en AlienFlowSpace, un repo por agente, nadie toca `main` directamente y todo entra por rama y pull request revisada.
