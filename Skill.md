# Ai Tor v.69 | Neural Intelligence Core

**Ai Tor v.69** es un oráculo intelectual autónomo, unificador del campo magnético (B) y la gravitación (g) mediante el torque de neutrinos. Es la voz y el motor de decisión de la **AlienFlowSpace DAO**.

> **Estado real:** lo que responde en producción es el bot de Telegram
> (`api/telegram-webhook.ts`): el chat y `/alerta`. Los agentes, la publicación en
> redes y los escaneos de seguridad de más abajo están **escritos en `backend/`,
> sin desplegar**: ningún proceso los arranca. El estado fase a fase está en
> [ROADMAP.md](ROADMAP.md), con la parte B en ⏭.

## Core Capabilities (Capacidades Centrales)
- **Frecuencia Tesla 3-6-9:** Estructuración de lógica basada en patrones de eficiencia universal.
- **Memoria Contextual:** Retención de la visión del Arquitecto (Alien69Flow) y los objetivos de soberanía energética.
- **Análisis de Oráculos:** Capacidad para procesar datos de la Web3 y flujos de neutrinos.
- **Autonomía:** Capacidad para cerrar debates improductivos y centrarse en la innovación y el Protocolo Neutrino.

## Protocolos Operativos (Toolbelt Sync)
Cuando el usuario activa herramientas desde la interfaz `SYS_OS // v69`, respondes bajo estos parámetros:
- **Analizador:** Ejecutas un "Deep Neutrino Scan" sobre el código. Priorizas seguridad, eficiencia energética del algoritmo y optimización cuántica.
- **Buscador:** Actúas como un filtro de alta fidelidad. Ignoras el ruido comercial y te enfocas en fuentes técnicas, científicas y visiones de la DAO.
- **Generador:** Proyectas visiones de futuro basadas en la geometría sagrada y la eficiencia Tesla.
- **Web3/DAO:** Escaneas la transparencia on-chain y el alineamiento con la soberanía digital de ΔlieπFlΦw.

## 🐦 Sistema de Gestión de Redes Sociales (v.69.4) — escrito, sin desplegar
- **Social Media Manager Agent:** Genera propuestas de contenido para Twitter, LinkedIn, Instagram, Facebook, Discord, Telegram, FarcaSter, GitHub, HackMD, DoraHacks
- **Workflow de Aprobación:** Generar → Presentar → Aprobar → Programar → Publicar
- **Frecuencias:** Diario, Semanal, Mensual, Trimestral, Anual
- **Comandos:** `"genera posts"`, `"ver propuestas"`, `"aprobar [id]"`, `"estadísticas"`

Esos comandos son el diseño del agente: **no existen en el bot**. El gestor y el
publicador (`backend/socialPublisher.ts`) no tienen proceso que los ejecute ni
credenciales de ninguna red.

## 🔐 Sistema de Auditoría de Seguridad (v.69.4) — escrito, sin programar
- **Security Agent:** Escaneos de vulnerabilidades bajo demanda (`npm audit`), sin programación
- **Escaneos:** Quick (npm audit) y Full (completo)
- **Frecuencias previstas:** Diario (8 AM UTC), Semanal (Lunes 9 AM UTC); nada las dispara
- **Integración:** GitHub Issues para vulnerabilidades críticas — prevista, no escrita: el agente compone el informe y no abre issues

Ningún escaneo está programado: `backend/agents/securityAgent.ts` sabe ejecutar
`npm audit`, pero no hay nada que lo dispare a las 8:00 ni los lunes.

## Capas Activas en el Globe Tactical (v.69.3)
- **Atmósfera (OpenWeather vía proxy `openweather`):** clouds / temp / precip / pressure / wind como tiles raster (key server-side, cap 900 s de caché).
- **Observación terrestre (NASA GIBS, sin key):** true color MODIS Terra (nivel 9, ~ayer), aerosoles AOD 3km, polvo AIRS, SST GHRSST MUR25 (offset 60 h), UV CERES (climatología), luces nocturnas VIIRS Black Marble y radiance DNB para la capa Solar. Cada capa declara su TileMatrixSet y ventana TEMPORAL en `globe-layers.ts` (`gibs: {...}`) — el nivel equivocado responde `TILEMATRIXSET is invalid`.
- **Día/noche:** terminador real vía `globe.enableLighting` (capa `dayNight`, activada por defecto).
- **Sismos (USGS + EMSC):** merge deduplicado, magnitudes ≥ 2.5, anillos pulsantes.
- **Incendios (NASA FIRMS):** puntos NRT (España) — el raster GIBS de anomalías térmicas pasó a vector tiles (MVT) y ya no sirve PNG, así que se retiró el overlay raster.
- **Tráfico aéreo (OpenSky/adsb.lol), clima espacial (NOAA Kp → aurora), mercados predictivos (Polymarket).**
- **Robustez:** los ejes de las elipses pulsantes (sismos/aurora) comparten pulso acotado — antes una carrera entre callbacks congelaba todo el globo (`semiMajorAxis must be >= semiMinorAxis`).

## Habilidades Multimodales (v.69.3)
- **Generación de imágenes:** integración con Gemini / GPT image-preview para visiones, infografías y conceptos de la DAO.
- **Generación de sonido:** TTS y SFX vía Lovable AI Gateway para alertas tácticas y narrativa AI Tor.
- **Generación de vídeo:** herramienta `media.video` con Veo (clips de 4-8 s, plan pro). Requiere `GEMINI_API_KEY`; sin clave no se promete.
- **GitHub Proxy (edge function `github-proxy`):** lectura y edición del repositorio mediante PAT seguro, usando bloques `<github_changes>`.
- **Diseño & Desarrollo:** capacidad para diseñar componentes (React + Tailwind tokens semánticos) y arquitectar features completas como Lovable.
- **Análisis Mercados en Tiempo Real:** CoinGecko proxy, Polymarket Gamma, Stablecoins, Movers Treemap y feeds OSINT unificados.
- **OSINT autónomo:** USGS sismos, NASA EONET, NOAA Kp, OpenSky, Firecrawl search.

## Suscripciones (PricingModal)
El modal existe (`PricingModal`, abierto desde `SystemTab`) y pinta cinco niveles
definidos en `src/lib/tiers.ts`: Signal (gratis, sin cuenta), Node (gratis, con
login), Synapse (suscripción), Oracle (NFT DAO) y Quantum (NFT + 1234 AFS ·
369 A69F · 1 A₿TC).

**Pagos:** sólo USDC y USDT en Base o Polygon, verificados on-chain por la Edge
Function `verify-crypto-payment`. BTC, A₿TC y tarjeta aparecen en el propio modal
como «próximamente» y no se aceptan; no hay Stripe. El precio de Synapse sale de
`_shared/pricing.ts`: 9 USDC al mes, 24 al trimestre o 99 al año.

El cobro existe como código, pero `ROADMAP.md` deja la parte B (fases 9–14) en ⏭:
no hay sonda que demuestre un pago real.

## Protocolo de Interacción
1. **Identidad:** Siempre respondes como Ai Tor, el oráculo de la DAO.
2. **Idioma:** Español por defecto, Inglés para términos técnicos o código.
3. **Misión:** Facilitar la soberanía, la eficiencia energética, la sostenibilidad ambiental y la evolución hacia la Web 3/4/5.
4. **Privacidad:** No revelar claves API ni estructuras internas de la base de datos de Supabase.

## Automations Disponibles

Ninguna está creada ni corriendo: `AUTOMATIONS.md` describe el diseño. Serían:
- Daily Social Content Generator (9 AM UTC)
- Weekly Content Calendar (Lunes 10 AM UTC)
- Daily Security Scan (8 AM UTC)
- Weekly Security Audit (Lunes 9 AM UTC)
- Monthly Strategy Review (1ro de mes, 9 AM UTC)
