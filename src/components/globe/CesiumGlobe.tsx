import { requirePresent } from "../../lib/require-present";
import { surfaceReadingLines } from "@/lib/surface-weather";
import { useEffect, useRef, useCallback, useState } from "react";
import {
  Ion,
  Viewer as CesiumViewer,
  Cartesian3,
  Color,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  defined,
  Math as CesiumMath,
  VerticalOrigin,
  HorizontalOrigin,
  NearFarScalar,
  PolylineGlowMaterialProperty,
  Cartesian2,
  ArcGisMapServerImageryProvider,
  GeographicTilingScheme,
  EllipsoidTerrainProvider,
  CallbackProperty,
  SkyBox,
  buildModuleUrl,
  UrlTemplateImageryProvider,
  ImageryLayer,
  ProviderViewModel,
  ArcType,
  LabelStyle,
  Transforms,
  HeadingPitchRoll,
  DistanceDisplayCondition,
} from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import type { HotspotData } from "./GlobeScene";
import type { UAPSighting } from "@/hooks/useUAPSightings";
import type { Earthquake } from "@/hooks/useEarthquakes";
import type { NasaEvent } from "@/hooks/useNasaEvents";
import type { Flight } from "@/hooks/useAirTraffic";
import type { Ship } from "@/hooks/useMarineTraffic";
import { GLOBE_LAYERS, type EnvLayerKey, type globeLayerDef } from "@/lib/globe-layers";
import { aircraftMarkerIcon } from "@/lib/aircraft-marker";
import { ROLE_LABELS, aircraftRole, altitudeBand } from "@/lib/aircraft-class";
import { clusterCellDegrees, clusterMapLabels, type MapLabelPoint } from "@/lib/label-clusters";
import { clusterGeoMarkers } from "@/lib/marker-clusters";
import {
  FLIGHT_MODEL_LIMIT,
  FLIGHT_MODEL_MAX_SCALE,
  FLIGHT_MODEL_RANGE_M,
  SHIP_MODEL_LIMIT,
  SHIP_MODEL_MAX_SCALE,
  SHIP_MODEL_RANGE_M,
  TRANSPORT_MODELS,
  flightModelKind,
  modelHeadingRadians,
  modelScale,
  normalizedTrack,
  shipModelKind,
} from "@/lib/transport-models";
import { CONFLICT_KIND_LABEL, type ConflictEvent } from "@/lib/conflict-events";
import { COSMIC_TRIGGER_ALTITUDE_M } from "@/lib/cosmic-scale";
import { createTerrariumTerrainProvider } from "@/lib/terrarium-terrain";
import {
  ZOOM_MAX_ALTITUDE_M,
  ZOOM_MIN_ALTITUDE_M,
  groundWidthFromFov,
  nextZoomAltitude,
} from "@/lib/globe-scale";
import type { ViewScale } from "./GlobeScaleHud";
import type { SatellitePosition } from "@/hooks/useSatellites";
import type { OutageEvent } from "@/hooks/useInternetOutages";
import type { IssPosition } from "@/hooks/connectors/useIssPosition";
import type { IonosphereMesh } from "@/hooks/connectors/useIonosphere";
import type { PlacedCamera } from "@/lib/live-camera-places";
import type { VanAllenBelts } from "@/hooks/connectors/useVanAllenBelts";
import type { SolarWind } from "@/hooks/connectors/useSolarWind";
import type { EnvironmentGrid } from "@/hooks/connectors/useEnvironmentGrid";
import { HELIOPAUSE_AU, FAST_WIND_KMS } from "@/hooks/connectors/useSolarWind";
import { beltRings } from "@/lib/van-allen-belts";
import { subsolarPoint } from "@/lib/solar-position";
import {
  CONFLICT_ZONES,
  CONFLICT_ICONS,
  CONFLICT_COLORS,
  CHOKEPOINTS,
  NUCLEAR_SITES,
  MILITARY_BASES,
  ECONOMIC_CENTERS,
  UNDERSEA_CABLES,
  PIPELINES,
} from "@/lib/geo-datasets";
import { GAMMA_IRRADIATORS } from "@/lib/gamma-irradiators";
import { isRasterLayer } from "@/lib/globe-layers";
import { tileOverscan } from "@/lib/tile-zoom";
import {
  ATMOSPHERE_SHELLS,
  SHELLS_VISIBLE_ABOVE_M,
  shellRadiusM,
} from "@/lib/atmosphere-shells";
import {
  DEFAULT_RADAR_PRESET,
  DEFAULT_SHELL_PRESET,
  shellFill,
} from "@/lib/globe-visuals";
import { resolveGlobeDetail } from "@/lib/globe-detail";
import { SUPABASE_URL } from "@/integrations/supabase/client";

/**
 * Fronteras y topónimos de Esri (capa de referencia transparente).
 *
 * La base es World_Imagery: satélite de un metro, pero sin una sola etiqueta
 * ni frontera, así que al acercarte no sabes si estás en Huelva o en Cádiz.
 * Esta capa pone lo que hace Google Maps: límites administrativos y nombres de
 * países, provincias y ciudades, dibujados encima de la imagen.
 */
const PLACES_TILE_URL =
  "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer";

/**
 * Cuánto se puede estirar una capa antes de ocultarla.
 *
 * Los productos GIBS son mallas de 0,1° a 1°: su último nivel de tesela está
 * entre 6 y 9, y al acercar la cámara no hay más detalle que pedir. Ocultarlas
 * en el primer nivel de ampliación —lo que hacía antes— dejaba la leyenda llena
 * de capas que desaparecían justo al mirar una ciudad, y el usuario creía que
 * estaban rotas. Ahora se toleran dos niveles con opacidad decreciente, y sólo
 * a partir del tercero se apaga: ahí la tesela ya cubre un continente y lo que
 * se ve sobre tu ciudad son píxeles de otra región del planeta.
 */
const MAX_UPSAMPLE_LEVELS = 2;

/**
 * Cadencia de la animación del radar.
 *
 * Los fotogramas están a 10 minutos entre sí; 700 ms por fotograma da una
 * vuelta a las dos horas en ~8 s, que es el ritmo al que se lee el movimiento
 * de una tormenta sin que parezca una diapositiva.
 */
const RADAR_FRAME_MS = 700;

/** OWM tiles are proxied server-side so the API key never reaches the bundle. */
const OWM_TILE_URL = (layerId: string) =>
  `/api/services/openweather?tile=${layerId}&z={z}&x={x}&y={y}`;

/**
 * Opacidad de cada campo de OpenWeatherMap.
 *
 * Las nubes bajan mucho respecto al 0,75 anterior: a esa opacidad tapaban el
 * radar de lluvia y el propio satélite, y el globo se veía como una mancha
 * blanca. Como contexto se leen igual de bien al 35 %.
 */
const OWM_ALPHA: Record<string, number> = {
  clouds_new: 0.35,
  precipitation_new: 0.8,
  pressure_new: 0.6,
  wind_new: 0.55,
  temp_new: 0.6,
};

/**
 * NASA GIBS (open, no API key) rasters. Every layer links its own
 * TileMatrixSet and TIME window — the wrong level answers `TILEMATRIXSET is
 * invalid for LAYER` and an out-of-range date answers 404 — so the level and
 * the date policy live in each layer's `gibs` config in globe-layers.ts.
 */
function gibsDate(offsetHours = 36): string {
  const d = new Date(Date.now() - offsetHours * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

function gibsTileUrl(cfg: NonNullable<globeLayerDef["gibs"]>): string {
  const time = cfg.timeless ? "" : `${cfg.date ?? gibsDate(cfg.dateOffsetHours ?? 36)}/`;
  return `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${cfg.layer}/default/${time}GoogleMapsCompatible_Level${cfg.level}/{z}/{y}/{x}.png`;
}

// The Cesium Ion token is never shipped to the browser bundle; it is fetched
// at runtime from the server-side `cesium-tiles` proxy.

const TACTICAL_COLORS: Record<string, string> = {
  finance: "#FFD700", tech: "#FFD700", uap: "#00FF41", ufo: "#00FF41",
  intel: "#00FF41", conflict: "#FF4444", geopolitical: "#0088FF",
  logistics: "#FF8844", cryptozoology: "#FF00FF", convergence: "#FFFFFF",
};

const HOTSPOT_DATA: HotspotData[] = [
  { lat: 35.7, lon: 51.4, intensity: 1, color: "#FF4444", name: "Tehran", country: "Iran", marketVolume: "$2.1B", trend: "-12%", topTokens: ["USDT", "BTC"], type: "conflict" },
  { lat: 32.0, lon: 34.8, intensity: 0.9, color: "#FF4444", name: "Tel Aviv", country: "Israel", marketVolume: "$8.4B", trend: "+5%", topTokens: ["ETH", "MATIC"], type: "conflict" },
  { lat: 29.3, lon: 47.9, intensity: 0.7, color: "#0088FF", name: "Kuwait City", country: "Kuwait", marketVolume: "$1.2B", trend: "+2%", topTokens: ["BTC", "BNB"], type: "geopolitical" },
  { lat: 26.2, lon: 50.5, intensity: 0.6, color: "#FFD700", name: "Manama", country: "Bahrain", marketVolume: "$0.8B", trend: "+8%", topTokens: ["BTC", "XRP"], type: "finance" },
  { lat: 24.4, lon: 54.6, intensity: 0.5, color: "#FFD700", name: "Abu Dhabi", country: "UAE", marketVolume: "$14.2B", trend: "+15%", topTokens: ["BTC", "ETH", "SOL"], type: "finance" },
  { lat: 51.5, lon: -0.1, intensity: 0.4, color: "#FFD700", name: "London", country: "UK", marketVolume: "$42.1B", trend: "+3%", topTokens: ["BTC", "ETH", "LINK"], type: "finance" },
  { lat: 48.8, lon: 2.3, intensity: 0.3, color: "#FFD700", name: "Paris", country: "France", marketVolume: "$12.8B", trend: "+1%", topTokens: ["BTC", "ETH"], type: "tech" },
  { lat: 52.5, lon: 13.4, intensity: 0.3, color: "#FFD700", name: "Berlin", country: "Germany", marketVolume: "$9.5B", trend: "+4%", topTokens: ["BTC", "DOT"], type: "tech" },
  { lat: 40.7, lon: -74.0, intensity: 0.5, color: "#FFD700", name: "New York", country: "USA", marketVolume: "$89.3B", trend: "+7%", topTokens: ["BTC", "ETH", "SOL", "DOGE"], type: "finance" },
  { lat: 38.9, lon: -77.0, intensity: 0.6, color: "#0088FF", name: "Washington DC", country: "USA", marketVolume: "$5.2B", trend: "+2%", topTokens: ["BTC", "ETH"], type: "geopolitical" },
  { lat: 34.0, lon: -118.2, intensity: 0.3, color: "#FFD700", name: "Los Angeles", country: "USA", marketVolume: "$18.7B", trend: "+6%", topTokens: ["SOL", "AVAX"], type: "tech" },
  { lat: 39.9, lon: 116.4, intensity: 0.7, color: "#0088FF", name: "Beijing", country: "China", marketVolume: "$35.6B", trend: "-3%", topTokens: ["BTC", "ETH"], type: "geopolitical" },
  { lat: 35.6, lon: 139.6, intensity: 0.4, color: "#FFD700", name: "Tokyo", country: "Japan", marketVolume: "$28.4B", trend: "+9%", topTokens: ["BTC", "XRP", "ASTR"], type: "finance" },
  { lat: 37.5, lon: 127.0, intensity: 0.3, color: "#FFD700", name: "Seoul", country: "South Korea", marketVolume: "$22.1B", trend: "+11%", topTokens: ["BTC", "ETH", "XRP"], type: "tech" },
  { lat: 55.7, lon: 37.6, intensity: 0.5, color: "#0088FF", name: "Moscow", country: "Russia", marketVolume: "$4.8B", trend: "-8%", topTokens: ["BTC", "USDT"], type: "geopolitical" },
  { lat: 48.7, lon: 37.5, intensity: 0.8, color: "#FF4444", name: "Donetsk", country: "Ukraine", marketVolume: "$0.1B", trend: "-25%", topTokens: ["USDT"], type: "conflict" },
];

const ARC_PAIRS = [[0, 5], [3, 8], [11, 13], [14, 6], [7, 12]];

const SEVERITY_SIZE: Record<string, number> = {
  critical: 14, high: 11, medium: 8, low: 6, signal: 5,
};

function hexToColor(hex: string, alpha = 1): Color {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return new Color(r, g, b, alpha);
}

const MARKER_GLYPHS: Record<string, string> = {
  quake: "⌁", fire: "▲", flight: "✈", ship: "◆", satellite: "✦",
  conflict: "✕", news: "!", bitcoin: "₿", outage: "⌁", market: "$", uap: "◉",
  camera: "▶", iss: "◈", belt: "☢", sun: "☉",
  drying: "☀", sea: "≈", snow: "❄", pollen: "✿",
};

/** Radio medio terrestre, para pasar la geometría del dipolo a metros. */
const EARTH_RADIUS_M = 6_378_137;

/** Color del cinturón exterior según lo que mide GOES. */
const BELT_LEVEL_COLORS: Record<VanAllenBelts["level"], string> = {
  quiet: "#38bdf8",
  elevated: "#facc15",
  high: "#fb7185",
  extreme: "#f43f5e",
};

/**
 * Pulse helper for the paired axes of a pulsing ellipse.
 *
 * `semiMajorAxis` and `semiMinorAxis` are two independent CallbackProperties:
 * evaluating the pulse in each one let a 50ms quantization-bucket straddle
 * make the minor axis larger than the major one, and
 * `semiMajorAxis must be >= semiMinorAxis` then froze the whole globe
 * (DeveloperError from EllipseGeometry). Cesium rebuilds the geometry reading
 * `semiMajorAxis` before `semiMinorAxis`, so `minor` clamps itself against the
 * major value computed in the same pass — the invariant now holds on every
 * evaluation, whatever the clock does.
 */
function makePulsePair(startTime: number, periodMs: number, amplitude: number, phase = 0) {
  let lastBucket = -1;
  let lastPulse = 1;
  let lastMajor = 0;
  const pulse = () => {
    const t = Math.floor((Date.now() - startTime) / 50) * 50;
    if (t !== lastBucket) {
      lastBucket = t;
      lastPulse = 1 + amplitude * Math.sin(((t % periodMs) / periodMs) * Math.PI * 2 + phase);
    }
    return lastPulse;
  };
  return {
    major: (base: number) => {
      lastMajor = base * pulse();
      return lastMajor;
    },
    minor: (base: number, factor: number) => Math.min(lastMajor, base * pulse() * factor),
  };
}

function markerIcon(type: string, color: string): string {
  const glyph = MARKER_GLYPHS[type] || "•";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><path d="M20 2 36 11v18L20 38 4 29V11Z" fill="#05070a" fill-opacity=".9" stroke="${color}" stroke-width="2"/><circle cx="20" cy="20" r="12" fill="${color}" fill-opacity=".16"/><text x="20" y="25" text-anchor="middle" font-family="monospace" font-size="16" font-weight="700" fill="${color}">${glyph}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Marcador de grupo: un único icono con la cuenta de lo que hay debajo.
 *
 * Al alejar, cientos de iconos del mismo tipo caen en la misma celda y la
 * Tierra se vuelve una alfombra de puntos. En vez de eso se pinta un icono por
 * celda con `×N`, y al acercarse el escalón baja y vuelven los marcadores
 * individuales. El tamaño crece con la cuenta (logarítmico, para que 400 no
 * tape media Europa) y el payload lleva los sitios agrupados para que el
 * panel de detalle siga contando algo.
 */
function clusterMarkerOptions(opts: {
  id: string;
  lat: number;
  lon: number;
  count: number;
  color: string;
  type: string;
  payload: {
    type: string;
    source: string;
    category: string;
    description?: (string) | undefined;
    severity?: (string) | undefined;
  };
}) {
  const { id, lat, lon, count, color, type, payload } = opts;
  const size = Math.min(34, 20 + Math.log2(count) * 3);
  return {
    id,
    position: Cartesian3.fromDegrees(lon, lat, 0),
    billboard: {
      image: markerIcon(type, color),
      width: size,
      height: size,
      scaleByDistance: new NearFarScalar(1e6, 1.15, 1e8, 0.45),
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    },
    label: {
      text: `×${count}`,
      font: "700 12px monospace",
      fillColor: hexToColor(color),
      outlineColor: Color.BLACK,
      outlineWidth: 3,
      style: LabelStyle.FILL_AND_OUTLINE,
      verticalOrigin: VerticalOrigin.BOTTOM,
      horizontalOrigin: HorizontalOrigin.CENTER,
      pixelOffset: new Cartesian2(0, -size * 0.55),
      scaleByDistance: new NearFarScalar(1e6, 1, 1e8, 0.4),
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    },
    properties: {
      sightingData: JSON.stringify({
        lat,
        lon,
        location: `${count} marcadores agrupados`,
        description:
          payload.description ??
          `${count} marcadores de tipo ${payload.type} en esta celda. Acerca la cámara para verlos por separado.`,
        type: payload.type,
        severity: payload.severity ?? "low",
        source: payload.source,
        category: payload.category,
        date_reported: "LIVE",
      }),
    } satisfies PlainEntityProperties,
  };
}

/** Propiedades planas de entidad: Cesium las envuelve en ConstantProperty. */
type PlainEntityProperties = Record<string, string | number | boolean>;

function eventPayload(data: Record<string, unknown>): PlainEntityProperties {
  return { sightingData: JSON.stringify(data) };
}

type LayerKey = "markets" | "uap" | "cryptozoo";

interface CesiumGlobeProps {
  onHotspotClick?: ((data: HotspotData | null) => void) | undefined;
  /** Fired when the camera pulls out past the globe, so the view can hand over
   *  to the cosmic zoom. Receives the camera altitude in metres. */
  onZoomFar?: ((altitudeMetres: number) => void) | undefined;
  /** Escala real de la vista (metros por píxel en el centro de la pantalla). */
  onViewScale?: ((scale: ViewScale | null) => void) | undefined;
  /** Botones de zoom de la barra de escala. `null` al desmontar. */
  onZoomControls?: ((controls: { zoomIn: () => void; zoomOut: () => void } | null) => void) | undefined;
  sightings?: (UAPSighting[]) | undefined;
  visibleLayers?: (Set<LayerKey>) | undefined;
  envLayers?: (Set<EnvLayerKey>) | undefined;
  flyTo?: ({ lat: number; lon: number; alt: number } | null) | undefined;
  kpIndex?: (number) | undefined;
  earthquakes?: (Earthquake[]) | undefined;
  nasaEvents?: (NasaEvent[]) | undefined;
  flights?: (Flight[]) | undefined;
  ships?: (Ship[]) | undefined;
  satellites?: (SatellitePosition[]) | undefined;
  outages?: (OutageEvent[]) | undefined;
  /** RainViewer radar tile template (null while unavailable). */
  rainTileUrl?: (string | null) | undefined;
  /**
   * Fotogramas del radar de las dos últimas horas, del más viejo al actual.
   *
   * Con más de uno, el globo los reproduce en bucle: una capa por fotograma y
   * sólo una visible, que es como funciona cualquier radar animado (el
   * compuesto de los últimos minutos leído en el tiempo, no una única imagen).
   */
  radarFrames?: ({ time: number; url: string }[]) | undefined;
  /** NOAA Ovation aurora mesh cells. */
  auroraCells?: ({ lat: number; lon: number; probability: number }[]) | undefined;
  /** NASA FIRMS active fire detections. */
  fires?: { id: string; lat: number; lon: number; brightness: number; confidence: string; source?: string | undefined }[];
  /** TeleGeography submarine cables. */
  cables?: ({ id: string; name: string; color: string; paths: [number, number][][] }[]) | undefined;
  /** Nodos Bitcoin alcanzables, un punto por país con su recuento. */
  bitcoinNodes?: ({ id: string; lat: number; lon: number; country: string; count: number }[]) | undefined;
  /** GDELT geolocated news events. */
  gdeltEvents?: ({ id: string; title: string; lat: number; lon: number; domain: string; url: string }[]) | undefined;
  /** Sucesos de violencia geolocalizados de las últimas 48 h (GDELT). */
  conflictEvents?: (ConflictEvent[]) | undefined;
  /** Open-Meteo surface wind / pressure vectors. */
  surfaceWeather?: ({
    id: string; name: string; lat: number; lon: number;
    pressureHpa: number | null; windSpeedMs: number | null; windDirectionDeg: number | null;
    temperatureC: number | null; humidityPercent: number | null;
    time: string;
  }[]) | undefined;
  /** ISS en su posición real (WhereTheISS.at). `null` mientras no hay medida. */
  iss?: (IssPosition | null) | undefined;
  /** Malla TEC de la ionosfera (NOAA SWPC GLOTEC). */
  ionosphere?: (IonosphereMesh | null) | undefined;
  /** Electrones >2 MeV medidos por GOES: intensidad del cinturón exterior. */
  vanAllen?: (VanAllenBelts | null) | undefined;
  /** Viento solar en L1: lo que infla la heliosfera. */
  solarWind?: (SolarWind | null) | undefined;
  /**
   * Cámaras del Alien con sede conocida. Al pulsarlas abren su ficha como
   * cualquier otro marcador; el directo se pide desde dentro de la ficha, así
   * que el visor no necesita saber nada de navegar a otro módulo.
   */
  cameras?: (PlacedCamera[]) | undefined;
  /** Rejilla ambiental de Open-Meteo: secado, polen, mar y nieve. */
  environment?: (EnvironmentGrid | null) | undefined;
}

export function CesiumGlobe({
  onHotspotClick, onZoomFar, onViewScale, onZoomControls, sightings = [], visibleLayers, envLayers, flyTo, kpIndex = 0,
  earthquakes = [], nasaEvents = [], flights = [], ships = [],
  satellites = [], outages = [],
  rainTileUrl = null, radarFrames = [], auroraCells = [], fires = [], cables = [],
  bitcoinNodes = [], gdeltEvents = [], conflictEvents = [], surfaceWeather = [],
  iss = null, ionosphere = null, cameras = [],
  vanAllen = null, solarWind = null, environment = null,
}: CesiumGlobeProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<CesiumViewer | null>(null);
  const owmLayersRef = useRef<Record<string, ImageryLayer>>({});
  const gibsLayersRef = useRef<Record<string, ImageryLayer>>({});
  /** Fronteras y topónimos: por encima de todo lo que se añada después. */
  const placesLayerRef = useRef<ImageryLayer | null>(null);
  const nightLightsRef = useRef<ImageryLayer | null>(null);
  /** Escala actual de la cámara, para decidir qué teselas no deben estirarse. */
  const scaleRef = useRef<{ mpp: number; lat: number } | null>(null);
  /** Capas encendidas por el usuario, leídas sin cerrar sobre props viejas. */
  const activeEnvLayersRef = useRef<Set<EnvLayerKey>>(new Set());
  /** Aplica el límite de ampliación a las capas ráster ya creadas. */
  const applyRasterLimitRef = useRef<(() => void) | null>(null);
  const rainLayerRef = useRef<ImageryLayer | null>(null);
  const rainUrlRef = useRef<string | null>(null);
  /** Una capa por fotograma de radar: sólo la del instante actual está visible. */
  const radarLayersRef = useRef<ImageryLayer[]>([]);
  /** Opacidad pedida por el visitante; se aplica a todos los fotogramas. */
  const radarOpacityRef = useRef(DEFAULT_RADAR_PRESET.alpha);
  const [radarOpacity, setRadarOpacity] = useState(DEFAULT_RADAR_PRESET.alpha);
  /** Hora del fotograma que se está viendo, para el reloj del radar. */
  const [radarTime, setRadarTime] = useState<number | null>(null);
  const shellEntityIdsRef = useRef<string[]>([]);
  // Referencias vivas a los cascarones para encenderlos y apagarlos desde el
  // manejador de cámara (Entity.show no admite una propiedad animada en Cesium).
  const shellEntitiesRef = useRef<Array<{ show: boolean }>>([]);
  // Ajuste de detalle reutilizable: lo llama el manejador de cámara y también
  // la carga asíncrona de la capa de referencia, que llega después.
  const syncWorldDetailRef = useRef<() => void>(() => {});
  const sightingEntityIdsRef = useRef<string[]>([]);
  const marketEntityIdsRef = useRef<string[]>([]);
  const arcEntityIdsRef = useRef<string[]>([]);
  const teslaAuraRef = useRef<string[]>([]);
  const quakeEntityIdsRef = useRef<string[]>([]);
  const nasaEntityIdsRef = useRef<string[]>([]);
  const flightEntityIdsRef = useRef<string[]>([]);
  const shipEntityIdsRef = useRef<string[]>([]);
  const staticEntityIdsRef = useRef<string[]>([]);
  /**
   * Repintado de los puntos fijos cuando el zoom cruza un escalón de
   * agrupación. El efecto que los construye vive aparte del que crea el
   * visor, así que la cámara lo llama a través de esta referencia.
   */
  /** Escalón de zoom vigente: 0 = sin agrupar, >0 = lado de celda en grados. */
  const [lodCell, setLodCell] = useState(0);
  const repaintStaticRef = useRef<(() => void) | null>(null);
  const satEntityIdsRef = useRef<string[]>([]);
  const outageEntityIdsRef = useRef<string[]>([]);
  const connectorEntityIdsRef = useRef<string[]>([]);
  const issEntityIdsRef = useRef<string[]>([]);
  const ionoEntityIdsRef = useRef<string[]>([]);
  const cameraEntityIdsRef = useRef<string[]>([]);
  const vanAllenEntityIdsRef = useRef<string[]>([]);
  const heliosphereEntityIdsRef = useRef<string[]>([]);
  const envGridEntityIdsRef = useRef<string[]>([]);

  const handleHotspotClick = useCallback(
    (data: HotspotData | null) => { onHotspotClick?.(data); },
    [onHotspotClick]
  );

  // Keep the callback in a ref so the viewer is never re-created when it changes.
  const onZoomFarRef = useRef(onZoomFar);
  onZoomFarRef.current = onZoomFar;
  const onViewScaleRef = useRef(onViewScale);
  onViewScaleRef.current = onViewScale;
  const onZoomControlsRef = useRef(onZoomControls);
  onZoomControlsRef.current = onZoomControls;

  // Initialize viewer once
  useEffect(() => {
    if (!containerRef.current) return;
    Ion.defaultAccessToken = "";
    // Pin asset resolution before Viewer initializes its moon, sky and workers.
    const assetResolver = buildModuleUrl as typeof buildModuleUrl & { setBaseUrl: (url: string) => void };
    assetResolver.setBaseUrl(`${window.location.origin}/cesium/`);

    // Perfil ligero en móvil/tablet o equipos con pocos núcleos: menos píxeles,
    // sin MSAA y menos teselas precargadas para que el planeta aparezca rápido.
    const lowPower =
      window.innerWidth < 1024 || (navigator.hardwareConcurrency || 8) <= 4;
    const viewer = new CesiumViewer(containerRef.current, {
      animation: false, baseLayerPicker: false, fullscreenButton: false,
      geocoder: false, homeButton: false, infoBox: false, sceneModePicker: false,
      selectionIndicator: false, timeline: false, navigationHelpButton: false,
      creditContainer: document.createElement("div"),
      terrainProvider: new EllipsoidTerrainProvider(),
      // Nitidez: en pantallas de alta densidad Cesium dibujaba a resolución CSS
      // y todo salía blando al acercarse. Se rinde a la densidad del panel con
      // un tope de 1,5× para no hundir la GPU con catorce capas encendidas.
      useBrowserRecommendedResolution: false,
      contextOptions: { webgl: { alpha: false } },
      msaaSamples: lowPower ? 1 : 4,
      // Start with no base layer so async imagery never wipes overlays that
      // were already added (that race made toggled-on layers invisible).
      baseLayer: false,
    });

    // Enable built-in Cesium sky with stars and atmosphere
    viewer.scene.backgroundColor = Color.BLACK;
    // El relleno del globo mientras no hay teselas es el que se veía azul:
    // Cesium usa Color.BLUE si nadie le dice otra cosa.
    viewer.scene.globe.baseColor = Color.fromCssColorString("#0b1220");
    viewer.scene.globe.enableLighting = false;
    viewer.scene.globe.atmosphereLightIntensity = 8.0;
    // Nitidez: a densidad nativa (hasta 2×) el borde del planeta y las costas
    // dejan de verse blandos al acercarse. El 1,5 anterior ahorraba GPU a costa
    // de que todo saliera medio píxel borroso en pantallas retina.
    viewer.resolutionScale = lowPower ? 1 : Math.min(Math.max(window.devicePixelRatio || 1, 1), 1.5);
    // Antialiasing por post-proceso: sin esto, las fronteras, los cables y el
    // limbo terrestre se dibujaban con escalones de un píxel.
    try {
      viewer.scene.postProcessStages.fxaa.enabled = true;
    } catch (e) {
      console.warn("[CesiumGlobe] FXAA no disponible:", e);
    }
    // Atmósfera pegada al suelo: es lo que da profundidad al satélite en las
    // distancias largas y hace que el planeta parezca un planeta.
    viewer.scene.globe.showGroundAtmosphere = true;

    // Perfil visual «Google Earth» (sin claves): aire con dispersión real, sol que
    // ilumina el terreno, bordes sin escalones y teselas nítidas al acercarse.
    try {
      const scene = viewer.scene;
      // 1. Aire: dispersión por fragmento y halo denso en el limbo. Es lo que
      //    da profundidad al planeta visto desde fuera y lo convierte en un
      //    planeta en vez de una bola de textura.
      const sky = scene.skyAtmosphere;
      if (sky) {
        sky.show = true;
        sky.perFragmentAtmosphere = true;
        sky.atmosphereLightIntensity = 12.0;
        sky.atmosphereMieAnisotropy = 0.9;
        sky.atmosphereMieScaleHeight = 12000;
        sky.hueShift = -0.05;
        sky.saturationShift = 0.2;
        sky.brightnessShift = 0.05;
      }
      // 2. Sol: el terreno y el aire se encienden con la posición real del
      //    astro (hora del sistema), no con una luz fija de estudio.
      scene.globe.enableLighting = true;
      scene.globe.dynamicAtmosphereLighting = true;
      scene.globe.dynamicAtmosphereLightingFromSun = true;
      if (scene.sun) {
        scene.sun.show = true;
        scene.sun.glowFactor = 1.0;
      }
      if (scene.moon) scene.moon.show = true;
      // 3. Antialiasing: FXAA sobre el MSAA 4x que pide el visor.
      scene.postProcessStages.fxaa.enabled = true;
      // 4. Nitidez: caché mayor y vecinas precargadas; el error de pantalla
      //    fino lo sigue ajustando `resolveGlobeDetail` según la altura.
      scene.globe.tileCacheSize = lowPower ? 600 : 2000;
      scene.globe.preloadAncestors = true;
      scene.globe.preloadSiblings = !lowPower;
      scene.fog.enabled = true;
      scene.fog.density = 0.0002;
    } catch (e) {
      console.warn("[CesiumGlobe] perfil visual parcial:", e);
    }

    // Relieve real: teselas Terrarium abiertas (sin token de Ion) en vez del
    // elipsoide liso. Si el proveedor no se puede construir, el visor sigue con
    // el elipsoide: el globo nunca se queda en blanco por el terreno.
    // Más teselas vivas y menos error de pantalla = se pide el nivel real de
    // detalle al acercarse (Google Earth) en vez de estirar la última. Va fuera
    // del `if (terrain)` porque la nitidez no debe depender de que el proveedor
    // de relieve esté disponible; el valor fino lo ajusta `syncWorldDetail`
    // según la altura de la cámara.
    viewer.scene.globe.tileCacheSize = lowPower ? 600 : 1500;
    viewer.scene.globe.maximumScreenSpaceError = lowPower ? 2.5 : 1.6;
    viewer.scene.globe.preloadSiblings = !lowPower;

    const terrain = createTerrariumTerrainProvider();
    if (terrain) {
      viewer.terrainProvider = terrain;
      viewer.scene.globe.depthTestAgainstTerrain = false;
    }

    // Atmósfera real de Cesium: cielo, halo y dispersión calculados por el
    // motor con la posición del Sol. Es la que se ve de serie desde ahora; los
    // cascarones de `atmosphere-shells.ts` quedan como capa opcional, porque
    // dos representaciones del mismo aire en el limbo lo dejan turbio.
    if (viewer.scene.skyAtmosphere) {
      try {
        viewer.scene.skyAtmosphere.perFragmentAtmosphere = true;
      } catch {
        // Versiones antiguas de Cesium sin dispersión por fragmento.
      }
      viewer.scene.skyAtmosphere.show = true;
      viewer.scene.skyAtmosphere.brightnessShift = 0.05;
      viewer.scene.skyAtmosphere.hueShift = -0.05;
      viewer.scene.skyAtmosphere.saturationShift = 0.2;
    }

    // Enable sun and moon
    if (viewer.scene.sun) viewer.scene.sun.show = true;
    if (viewer.scene.moon) viewer.scene.moon.show = true;

    // Dense star field skybox (bundled Tycho star catalog — no CORS dependency)
    try {
      viewer.scene.skyBox = new SkyBox({
        sources: {
          positiveX: buildModuleUrl("Assets/Textures/SkyBox/tycho2t3_80_px.jpg"),
          negativeX: buildModuleUrl("Assets/Textures/SkyBox/tycho2t3_80_mx.jpg"),
          positiveY: buildModuleUrl("Assets/Textures/SkyBox/tycho2t3_80_py.jpg"),
          negativeY: buildModuleUrl("Assets/Textures/SkyBox/tycho2t3_80_my.jpg"),
          positiveZ: buildModuleUrl("Assets/Textures/SkyBox/tycho2t3_80_pz.jpg"),
          negativeZ: buildModuleUrl("Assets/Textures/SkyBox/tycho2t3_80_mz.jpg"),
        },
      });
    } catch (e) {
      console.warn("Skybox init failed, using default stars:", e);
    }

    // NO atmosphere ellipsoid entity — using Cesium's built-in skyAtmosphere instead

    viewerRef.current = viewer;

    // Solo en desarrollo: deja el visor accesible desde la consola para poder
    // comprobar capas, cámara y teselas reales sin adivinar por la pantalla.
    if (import.meta.env.DEV) {
      (window as unknown as { __cesiumViewer?: (unknown) | undefined }).__cesiumViewer = viewer;
    }

    // Deterministic async init: base → night lights → (env layers effect runs separately).
    // No parallel .then() chains — everything is awaited in order so removeAll() never
    // wipes overlays that a faster-resolving promise might have already added.
    (async () => {
      try {
        // 1. La base entra al fondo de la pila, sin vaciar lo que ya haya.
        //
        // Antes esto era un `removeAll()` y era una carrera: el proveedor se
        // resuelve de forma asíncrona, así que las capas que entretanto habían
        // añadido los efectos (el radar de lluvia, la primera entre todas)
        // desaparecían al llegar la base. Ahora la base se limita a bajar al
        // fondo, que es lo único que hacía falta.

        // 2. Base satellite imagery FIRST (bottom of stack).
        // 2. Imagen base síncrona: el proveedor de plantilla de teselas no resuelve
        // nada por red antes de crear la capa, así que la Tierra ya sale con foto en
        // el primer fotograma. El `fromUrl` de ArcGIS era asíncrono y durante ese
        // hueco se veía el relleno plano del motor.
        const baseLayer = viewer.imageryLayers.addImageryProvider(
          new UrlTemplateImageryProvider({
            url: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
            maximumLevel: 19,
            credit: "Esri, Maxar, Earthstar Geographics",
          }),
        );
        viewer.imageryLayers.lowerToBottom(baseLayer);

        // Fronteras y topónimos sobre la imagen base: sin esto el mapa es una
        // foto de satélite sin un solo nombre, que es lo que se veía al
        // acercarse a España. Va último y se mantiene arriba (ver más abajo),
        // para que las capas de datos no la tapen.
        try {
          const placesProvider = await ArcGisMapServerImageryProvider.fromUrl(PLACES_TILE_URL);
          if (viewer.isDestroyed()) return;
          const places = viewer.imageryLayers.addImageryProvider(placesProvider);
          places.alpha = 0.9;
          // Se enciende desde `syncWorldDetail`: a escala de planeta los
          // topónimos de todos los países a la vez son ruido, y además pedían
          // teselas de nivel 23 para dibujar una línea.
          places.show = false;
          placesLayerRef.current = places;
          // La referencia se resolvió tarde: se vuelve a aplicar el criterio de
          // altura para no dejar los topónimos apagados hasta el primer zoom.
          syncWorldDetailRef.current();
        } catch (e) {
          console.warn("Places/boundaries layer failed:", e);
        }

        // 3. Night lights SECOND (above base, below weather overlays).
        //
        // Antes se pedía el asset 3812 de Cesium Ion, pero el token está en
        // blanco (`Ion.defaultAccessToken = ""`), así que Ion contestaba 401 y
        // el globo se quedaba sin luces nocturnas. NASA GIBS sirve la misma
        // capa (VIIRS City Lights) con CORS abierto y sin credencial.
        try {
          const nlProvider = new UrlTemplateImageryProvider({
            url: "https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/VIIRS_CityLights_2012/default/500m/{z}/{y}/{x}.jpeg",
            tilingScheme: new GeographicTilingScheme(),
            // El conjunto de matrices `500m` de GIBS tiene los niveles 0–7
            // (comprobado en su WMTSCapabilities). Pedir el 8 devuelve 400
            // TileOutOfRange y la capa se queda con huecos al acercarse; con
            // el tope en 7 Cesium reutiliza la última tesela válida.
            maximumLevel: 7,
          });
          if (viewer.isDestroyed()) return;
          const nl = viewer.imageryLayers.addImageryProvider(nlProvider);
          nl.dayAlpha = 0.0;
          nl.nightAlpha = 0.9;
          nl.brightness = 2.0;
          nightLightsRef.current = nl;
          viewer.imageryLayers.lowerToBottom(nl);
          viewer.imageryLayers.raise(nl);
        } catch (e) {
          console.warn("Night lights failed:", e);
        }
      } catch (e) {
        console.warn("ArcGIS base imagery failed:", e);
      }
    })();

    // Click handler
    const handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((click: { position: Cartesian2 }) => {
      const picked = viewer.scene.pick(click.position);
      if (defined(picked) && picked.id?.properties) {
        // Una cámara del Alien NO cambia de módulo al pulsarla: abre su ficha
        // como cualquier otro marcador y el directo se pide desde dentro, para
        // que el clic nunca saque al operador del globo antes de leer nada.
        // `cameraId` viaja en el hotspot para que la ficha sepa qué abrir.
        const cameraId = picked.id.properties.cameraId?.getValue();
        const idx = picked.id.properties.hotspotIndex?.getValue();
        if (idx !== undefined && HOTSPOT_DATA[idx]) {
          handleHotspotClick(HOTSPOT_DATA[idx]);
          return;
        }
        const sightingData = picked.id.properties.sightingData?.getValue();
        if (sightingData) {
          try {
            const parsed = JSON.parse(sightingData);
            handleHotspotClick({
              lat: parsed.lat, lon: parsed.lon,
              intensity: parsed.severity === "critical" ? 1 : 0.5,
              // Las cámaras conservan el rosa de su marcador en la ficha.
              color: parsed.type === "camera" ? "#f472b6" : TACTICAL_COLORS[parsed.category] || "#00FF41",
              name: parsed.location, country: parsed.category?.toUpperCase() || "UAP",
              marketVolume: parsed.source || "Unknown", trend: parsed.date_reported || "",
              topTokens: [parsed.type || "unknown"], type: parsed.category || "uap",
              description: parsed.description || "",
              source: parsed.source || "Unknown",
              timestamp: parsed.date_reported || "LIVE",
              reliability: parsed.reliability || undefined,
              ...(typeof cameraId === "string" && cameraId ? { cameraId } : {}),
            });
          } catch { /* ignore */ }
          return;
        }
      }
      handleHotspotClick(null);
    }, ScreenSpaceEventType.LEFT_CLICK);

    viewer.camera.flyTo({
      destination: Cartesian3.fromDegrees(20, 20, 20000000),
      orientation: { heading: CesiumMath.toRadians(0), pitch: CesiumMath.toRadians(-90), roll: 0 },
      duration: 0,
    });

    // Hand over to the cosmic zoom once the camera is far enough out that the
    // globe no longer fills the view. Threshold lives in CosmicZoom.
    const onCameraChanged = () => {
      const altitude = viewer.camera.positionCartographic?.height ?? 0;
      if (altitude > COSMIC_TRIGGER_ALTITUDE_M) onZoomFarRef.current?.(altitude);
    };
    viewer.camera.changed.addEventListener(onCameraChanged);

    // Los marcadores fijos se agrupan por altura: la cámara avisa y el efecto
    // de las capas decide si el zoom cruzó un escalón (y sólo entonces
    // reconstruye sus entidades).
    /**
     * Nitidez y etiquetas según la altura de la cámara.
     *
     * Es la diferencia entre «foto estirada» y mapa: de lejos se pide un error
     * de pantalla holgado (menos teselas, más fluidez) y de cerca se aprieta
     * hasta 0,9 px, que es el nivel al que el satélite de Esri se ve nítido. Las
     * fronteras y los topónimos sólo aparecen cuando hay una región que
     * nombrar.
     */
    const syncWorldDetail = () => {
      if (viewer.isDestroyed()) return;
      const altitude = viewer.camera.positionCartographic?.height ?? 0;
      const detail = resolveGlobeDetail(altitude);
      if (viewer.scene.globe.maximumScreenSpaceError !== detail.maximumScreenSpaceError) {
        viewer.scene.globe.maximumScreenSpaceError = detail.maximumScreenSpaceError;
      }
      if (placesLayerRef.current) {
        placesLayerRef.current.show = detail.showPlaces;
      }
      // Las envolturas sólo existen mirando el planeta desde fuera.
      const shellsVisible = altitude > SHELLS_VISIBLE_ABOVE_M;
      for (const shell of shellEntitiesRef.current) shell.show = shellsVisible;
    };
    // Un primer ajuste ya, sin esperar a que alguien mueva la cámara.
    syncWorldDetailRef.current = syncWorldDetail;
    syncWorldDetail();

    const onCameraLod = () => {
      syncWorldDetail();
      repaintStaticRef.current?.();
      // Los marcadores vivos (vuelos, barcos, incendios, cámaras…) viven en
      // efectos aparte. Guardamos el escalón en estado para que sólo se
      // reconstruyan al cruzarlo, no en cada frame de la cámara.
      const cell = clusterCellDegrees(viewer.camera.positionCartographic?.height ?? 0);
      setLodCell((prev) => (prev === cell ? prev : cell));
    };
    viewer.camera.changed.addEventListener(onCameraLod);
    viewer.camera.moveEnd.addEventListener(onCameraLod);
    onCameraLod();

    // Límites de acercamiento reales. Sin suelo, la rueda seguía metiendo la
    // cámara dentro del elipsoide (pantalla negra sin detalle); sin techo, el
    // globo se alejaba indefinidamente en vez de pasar al zoom cósmico.
    const controller = viewer.scene.screenSpaceCameraController;
    controller.minimumZoomDistance = ZOOM_MIN_ALTITUDE_M;
    controller.maximumZoomDistance = ZOOM_MAX_ALTITUDE_M;
    // `camera.changed` sólo dispara cuando la cámara se mueve más de este
    // porcentaje: con el 0,5 % por defecto la escala se quedaba atrás.
    viewer.camera.percentageChanged = 0.01;

    // Botones de la barra de escala: un paso = 60 % de la altura, con los mismos
    // topes que la rueda (250 m … 63 000 km). `zoomIn`/`zoomOut` mueven la cámara
    // a lo largo de su dirección de vista, así que respetan la inclinación.
    const applyZoom = (direction: "in" | "out") => {
      if (viewer.isDestroyed()) return;
      const height = viewer.camera.positionCartographic?.height;
      if (!height || !Number.isFinite(height)) return;
      const target = nextZoomAltitude(height, direction);
      if (target === null) return;
      const delta = Math.abs(height - target);
      if (direction === "in") viewer.camera.zoomIn(delta);
      else viewer.camera.zoomOut(delta);
    };
    onZoomControlsRef.current?.({
      zoomIn: () => applyZoom("in"),
      zoomOut: () => applyZoom("out"),
    });

    // Escala real: se proyectan dos píxeles a la misma altura a ambos lados del
    // centro de la pantalla y se mide la distancia geodésica sobre el globo.
    // Así la barra dice kilómetros de verdad, incluso con la cámara inclinada.
    const measureScale = () => {
      if (viewer.isDestroyed()) return;
      const scene = viewer.scene;
      const canvas = scene.canvas;
      const width = canvas.clientWidth || canvas.width;
      const height = canvas.clientHeight || canvas.height;
      const altitude = viewer.camera.positionCartographic?.height ?? 0;
      if (!width || !height) return;

      const sample = (x: number) => {
        const pixel = new Cartesian2(x, height / 2);
        const ray = viewer.camera.getPickRay(pixel);
        const hit = ray ? scene.globe.pick(ray, scene) : undefined;
        return hit ?? viewer.camera.pickEllipsoid(pixel, scene.globe.ellipsoid);
      };
      const left = sample(width / 2 - 60);
      const right = sample(width / 2 + 60);

      // El campo de visión viaja con la escala: la etiqueta de la vista («globo
      // entero», «hemisferio») y el tope del horizonte dependen de él, no de la
      // altura sola.
      const fovY = (viewer.camera.frustum as { fovy?: (number) | undefined }).fovy ?? CesiumMath.toRadians(60);
      const aspect = width / height;

      let metresPerPixel = Number.NaN;
      let estimated = true;
      if (left && right) {
        const span = Cartesian3.distance(left, right);
        if (span > 0.1) {
          metresPerPixel = span / 120;
          estimated = false;
        }
      }
      if (!Number.isFinite(metresPerPixel)) {
        metresPerPixel = groundWidthFromFov(altitude, fovY, aspect) / width;
      }

      onViewScaleRef.current?.({
        altitudeM: altitude,
        metresPerPixel,
        viewportWidthPx: width,
        fovYRad: fovY,
        aspectRatio: aspect,
        // La latitud viaja con la escala porque el nivel de tesela que pide
        // Cesium depende de ella: la misma resolución en metros es un nivel
        // menos de zoom a 60° que en el ecuador. Sin este dato, el aviso de
        // «tesela ampliada» saltaría un nivel tarde en el norte.
        latitudeDeg: CesiumMath.toDegrees(viewer.camera.positionCartographic?.latitude ?? 0),
        estimated,
      });

      // La misma escala decide qué teselas no se pueden estirar más.
      scaleRef.current = {
        mpp: metresPerPixel,
        lat: CesiumMath.toDegrees(viewer.camera.positionCartographic?.latitude ?? 0),
      };
      applyRasterLimitRef.current?.();
    };

    /**
     * Apaga suavemente (o esconde) las capas ráster cuya fuente ya no llega al
     * nivel que pide la cámara.
     *
     * A un nivel de ampliación se deja al 50 % de opacidad: es el doble de
     * píxel, se nota poco. A dos o más, la tesela cubre un continente y sobre
     * tu ciudad se ven los píxeles de otra región del planeta —el «efecto
     * lluvia de la India sobre España»— así que la capa desaparece. La insignia
     * del panel sigue diciendo qué capa está fuera y por qué.
     */
    applyRasterLimitRef.current = () => {
      if (viewer.isDestroyed()) return;
      const scale = scaleRef.current;
      const active = activeEnvLayersRef.current;
      if (!scale) return;
      for (const def of GLOBE_LAYERS) {
        if (!isRasterLayer(def) || !active.has(def.key)) continue;
        const layer = def.gibs
          ? gibsLayersRef.current[def.gibs.layer]
          : owmLayersRef.current[def.owm as string];
        if (!layer) continue;
        const overscan = tileOverscan(def, scale.mpp, scale.lat);
        const levels = overscan ? overscan.levels : 0;
        const baseAlpha = def.gibs ? (def.gibs.alpha ?? 0.8) : (OWM_ALPHA[def.owm as string] ?? 0.7);
        const allowed = def.gibs?.maxUpsample ?? MAX_UPSAMPLE_LEVELS;
        if (levels > allowed) {
          layer.show = false;
          continue;
        }
        layer.show = true;
        // Nivel nativo, doble de píxel y cuádruple: se atenúa con la ampliación
        // para que la capa siga localizada sin tapar el mapa de debajo.
        layer.alpha = levels === 0 ? baseAlpha : baseAlpha * (levels === 1 ? 0.5 : 0.3);
      }

      // Las luces nocturnas son un compuesto de 2012 con techo en z7: a partir
      // de ahí se convierten en manchas de ciudades que no son las que miras.
      const nightLights = nightLightsRef.current;
      if (nightLights) {
        const nightOverscan = tileOverscan({ gibs: { level: 7 } }, scale.mpp, scale.lat);
        nightLights.show = active.has("nightLights") && !nightOverscan;
      }

      // La capa de fronteras debe seguir arriba aunque se añadan teselas nuevas.
      if (placesLayerRef.current) viewer.imageryLayers.raiseToTop(placesLayerRef.current);
    };

    let scaleFrame = 0;
    const scheduleScale = () => {
      if (scaleFrame) return;
      scaleFrame = requestAnimationFrame(() => {
        scaleFrame = 0;
        measureScale();
      });
    };
    viewer.camera.changed.addEventListener(scheduleScale);
    viewer.camera.moveEnd.addEventListener(scheduleScale);
    const resizeObserver =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => scheduleScale());
    if (containerRef.current) resizeObserver?.observe(containerRef.current);
    scheduleScale();

    return () => {
      handler.destroy();
      if (scaleFrame) cancelAnimationFrame(scaleFrame);
      resizeObserver?.disconnect();
      if (!viewer.isDestroyed()) {
        viewer.camera.changed.removeEventListener(onCameraChanged);
        viewer.camera.changed.removeEventListener(onCameraLod);
        viewer.camera.changed.removeEventListener(scheduleScale);
        viewer.camera.moveEnd.removeEventListener(onCameraLod);
        viewer.camera.moveEnd.removeEventListener(scheduleScale);
        viewer.destroy();
      }
      onViewScaleRef.current?.(null);
      onZoomControlsRef.current?.(null);
      viewerRef.current = null;
    };
  }, [handleHotspotClick]);

  // Environmental imagery overlays (OpenWeatherMap via secure proxy)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    const active = envLayers ?? new Set<EnvLayerKey>();
    activeEnvLayersRef.current = active;
    
    console.log("[CesiumGlobe] envLayers changed:", Array.from(active));

    GLOBE_LAYERS.filter((l) => l.owm).forEach((def) => {
      const id = def.owm as string;
      const existing = owmLayersRef.current[id];
      const shouldShow = active.has(def.key);
      const alpha = OWM_ALPHA[id] ?? 0.7;

      if (shouldShow && !existing) {
        try {
          const imageryProvider = new UrlTemplateImageryProvider({
            url: OWM_TILE_URL(id),
            maximumLevel: 10,
            minimumLevel: 0,
            credit: "OpenWeatherMap",
          });
          const layer = viewer.imageryLayers.addImageryProvider(imageryProvider);
          layer.alpha = alpha;
          owmLayersRef.current[id] = layer;
        } catch (e) {
          console.error("[CesiumGlobe] OWM layer add FAILED:", id, e);
        }
      } else if (existing) {
        try {
          existing.show = shouldShow;
          existing.alpha = shouldShow ? alpha : 0;
        } catch (e) {
          console.error("[CesiumGlobe] OWM layer toggle FAILED:", id, e);
        }
      }
    });

    // NASA GIBS imagery overlays (no key required).
    // NASA GIBS raster overlays (no key required), driven by the `gibs` config
    // on each layer definition so panel data and renderer can never drift.
    GLOBE_LAYERS.filter((l) => l.gibs).forEach((def) => {
      const cfg = def.gibs as NonNullable<globeLayerDef["gibs"]>;
      const shouldShow = active.has(def.key);
      const alpha = cfg.alpha ?? 0.8;
      const existing = gibsLayersRef.current[cfg.layer];
      if (shouldShow && !existing) {
        try {
          const provider = new UrlTemplateImageryProvider({
            url: gibsTileUrl(cfg),
            maximumLevel: cfg.level,
            minimumLevel: 0,
            credit: "NASA GIBS / EOSDIS",
          });
          const l = viewer.imageryLayers.addImageryProvider(provider);
          l.alpha = alpha;
          gibsLayersRef.current[cfg.layer] = l;
        } catch (e) {
          console.error("[CesiumGlobe] GIBS layer add failed:", cfg.layer, e);
        }
      } else if (existing) {
        existing.show = shouldShow;
        existing.alpha = shouldShow ? alpha : 0;
      }
    });

    // Con las capas nuevas ya creadas, se aplica el límite de ampliación y se
    // devuelve fronteras/topónimos a la cima de la pila.
    applyRasterLimitRef.current?.();

    // Atmosphere halo toggle
    if (viewer.scene.skyAtmosphere) {
      viewer.scene.skyAtmosphere.show = active.has("atmosphere");
    }

    // Day/night terminator: real solar lighting. Only applied when the caller
    // supplies an env-layer set, so callers without one keep the init default.
    if (envLayers) {
      viewer.scene.globe.enableLighting = active.has("dayNight");
    }
  }, [envLayers]);

  // Tesla Aurora — dynamic polar rings reacting to Kp + solarActivity layer toggle
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    // Clean previous aurora entities
    teslaAuraRef.current.forEach(id => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });
    teslaAuraRef.current = [];

    const active = envLayers ?? new Set<EnvLayerKey>();
    if (kpIndex <= 3 || !active.has("solarActivity")) return;

    const intensity = Math.min((kpIndex - 3) / 6, 1);
    const startTime = Date.now();

    // Create aurora ring-3 bands at both poles
    const poles = [
      { lat: 67, suffix: "n", colors: ["#00FFCC", "#7B2FFF", "#00FF41"] },
      { lat: -67, suffix: "s", colors: ["#7B2FFF", "#00FFCC", "#FF00FF"] },
    ];

    poles.forEach(({ lat, suffix, colors }) => {
      // Multiple thin rings at different latitudes to simulate aurora oval
      for (let ring = 0; ring < 3; ring++) {
        const ringLat = lat + (lat > 0 ? -ring * 3 : ring-3 * 3);
        const entityId = `aurora-${suffix}-${ring}`;
        const baseRadius = 400000 + ring-3 * 200000;
        const color = colors[ring];
        const pulse = makePulsePair(startTime, 6000, 0.15, ring);

        viewer.entities.add({
          id: entityId,
          position: Cartesian3.fromDegrees(0, ringLat, 80000 + ring-3 * 30000),
          ellipse: {
            semiMajorAxis: new CallbackProperty(() => pulse.major(baseRadius), false),
            semiMinorAxis: new CallbackProperty(() => pulse.minor(baseRadius, 0.6), false),
            material: hexToColor(requirePresent(color), 0.03 + intensity * 0.05),
            outline: true,
            outlineColor: hexToColor(requirePresent(color), 0.08 + intensity * 0.12),
            outlineWidth: 1,
            height: 80000 + ring-3 * 30000,
          },
        });
        teslaAuraRef.current.push(entityId);
      }
    });
  }, [kpIndex, envLayers]);

  // Earthquake entities — pulsing red rings
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    quakeEntityIdsRef.current.forEach(id => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });
    quakeEntityIdsRef.current = [];

    // La capa tiene interruptor en la leyenda: si está apagada no se pinta nada,
    // en vez de dibujar los sismos siempre y dejar el control sin efecto.
    if (envLayers && !envLayers.has("earthquakes")) return;

    const significant = earthquakes.filter(q => q.magnitude >= 2.5).slice(0, 100);

    // A escala global, cien sismos se solapan en las mismas fallas. Se agrupan
    // por celda y el grupo hereda la magnitud del mayor, que es el que importa.
    const quakeGroups = clusterGeoMarkers(
      significant.map((quake, index) => ({
        id: `quake-${index}`,
        index,
        lat: quake.lat,
        lon: quake.lon,
        quake,
      })),
      lodCell,
    );

    quakeGroups.forEach((group) => {
      if (group.kind === "cluster") {
        const strongest = group.items.reduce((best, item) =>
          item.quake.magnitude > best.quake.magnitude ? item : best,
        );
        const entityId = `quake-cluster-${group.id}`;
        viewer.entities.add(clusterMarkerOptions({
          id: entityId,
          lat: group.lat,
          lon: group.lon,
          count: group.items.length,
          color: "#FF4444",
          type: "quake",
          payload: {
            type: "quake",
            source: strongest.quake.id.startsWith("emsc-") ? "EMSC" : "USGS",
            category: "quake",
            severity: strongest.quake.magnitude >= 6 ? "critical" : strongest.quake.magnitude >= 5 ? "high" : "medium",
            description:
              `${group.items.length} sismos en esta zona · el mayor M${strongest.quake.magnitude.toFixed(1)}` +
              (strongest.quake.place ? ` · ${strongest.quake.place}` : ""),
          },
        }));
        quakeEntityIdsRef.current.push(entityId);
        return;
      }

      const q = group.item.quake;
      const i = group.item.index;
      const entityId = `quake-${i}`;
      const baseRadius = Math.max(20000, q.magnitude * 30000);
      const startTime = Date.now();
      const pulse = makePulsePair(startTime, 4000, 0.3);

      viewer.entities.add({
        id: entityId,
        position: Cartesian3.fromDegrees(q.lon, q.lat, 0),
        ellipse: {
          semiMajorAxis: new CallbackProperty(() => pulse.major(baseRadius), false),
          semiMinorAxis: new CallbackProperty(() => pulse.minor(baseRadius, 0.98), false),
          material: Color.fromCssColorString("#FF4444").withAlpha(
            Math.min(0.6, q.magnitude / 10)
          ),
          outline: true,
          outlineColor: Color.fromCssColorString("#FF4444").withAlpha(0.8),
          outlineWidth: 1,
          height: 0,
        },
        billboard: {
          image: markerIcon("quake", "#FF4444"), width: 28, height: 28,
          verticalOrigin: VerticalOrigin.CENTER,
          scaleByDistance: new NearFarScalar(1e6, 1.1, 1e8, 0.35),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: q.magnitude >= 4.5 ? {
          text: `${q.magnitude.toFixed(1)}`,
          font: "9px monospace",
          fillColor: Color.fromCssColorString("#FF4444"),
          outlineColor: Color.BLACK,
          outlineWidth: 2,
          style: 2,
          verticalOrigin: VerticalOrigin.BOTTOM,
          pixelOffset: new Cartesian2(0, -8),
          scaleByDistance: new NearFarScalar(1e6, 0.8, 1e8, 0.2),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        } : requirePresent(undefined),
        properties: eventPayload({
          lat: q.lat, lon: q.lon, location: q.place || "Earthquake",
          description: `Magnitude ${q.magnitude.toFixed(1)} · depth ${q.depth} km`,
          type: "quake", severity: q.magnitude >= 6 ? "critical" : q.magnitude >= 5 ? "high" : "medium",
          source: q.id.startsWith("emsc-") ? "EMSC" : "USGS", category: "quake",
          date_reported: new Date(q.time).toISOString(), reliability: "Official seismic feed",
        }),
      });
      quakeEntityIdsRef.current.push(entityId);
    });
  }, [earthquakes, envLayers, lodCell]);

  // NASA EONET events — yellow warning points
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    nasaEntityIdsRef.current.forEach(id => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });
    nasaEntityIdsRef.current = [];

    const eventGroups = clusterGeoMarkers(
      nasaEvents.map((evt, index) => ({
        id: `nasa-${index}`,
        index,
        lat: evt.lat,
        lon: evt.lon,
        evt,
      })),
      lodCell,
    );

    eventGroups.forEach((group) => {
      if (group.kind === "cluster") {
        const entityId = `nasa-cluster-${group.id}`;
        const wildfires = group.items.filter((item) =>
          item.evt.category.toLowerCase().includes("fire"),
        ).length;
        viewer.entities.add(clusterMarkerOptions({
          id: entityId,
          lat: group.lat,
          lon: group.lon,
          count: group.items.length,
          color: wildfires ? "#FF8844" : "#FFDD00",
          type: wildfires ? "fire" : "news",
          payload: {
            type: "hazard",
            source: "NASA EONET",
            category: "nasa",
            severity: "medium",
            description:
              `${group.items.length} eventos de EONET en esta zona` +
              (wildfires ? ` · ${wildfires} de tipo incendio` : ""),
          },
        }));
        nasaEntityIdsRef.current.push(entityId);
        return;
      }

      const evt = group.item.evt;
      const i = group.item.index;
      const entityId = `nasa-${i}`;
      const isWildfire = evt.category.toLowerCase().includes("wildfire") || evt.category.toLowerCase().includes("fire");
      const color = isWildfire ? "#FF8844" : "#FFDD00";
      const emoji = isWildfire ? "🔥" : "⚠️";

      viewer.entities.add({
        id: entityId,
        position: Cartesian3.fromDegrees(evt.lon, evt.lat, 0),
        billboard: {
          image: markerIcon(isWildfire ? "fire" : "news", color), width: 26, height: 26,
          scaleByDistance: new NearFarScalar(1e6, 1.2, 1e8, 0.4),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: eventPayload({
          lat: evt.lat, lon: evt.lon, location: evt.title,
          description: `${evt.category} · NASA Earth Observatory Natural Event Tracking`,
          type: isWildfire ? "fire" : "hazard", severity: "medium", source: "NASA EONET",
          category: "nasa", date_reported: evt.date || "Active", reliability: "Official satellite feed",
        }),
        label: {
          text: `${emoji} ${evt.title.substring(0, 20)}`,
          font: "9px monospace",
          fillColor: hexToColor(color, 0.9),
          outlineColor: Color.BLACK,
          outlineWidth: 2,
          style: 2,
          verticalOrigin: VerticalOrigin.BOTTOM,
          horizontalOrigin: HorizontalOrigin.CENTER,
          pixelOffset: new Cartesian2(0, -10),
          scaleByDistance: new NearFarScalar(1e6, 0.8, 1e8, 0.15),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
      nasaEntityIdsRef.current.push(entityId);
    });
  }, [nasaEvents, lodCell]);

  // Market hotspots layer
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    marketEntityIdsRef.current.forEach(id => {
      const e = viewer.entities.getById(id); if (e) viewer.entities.remove(e);
    });
    arcEntityIdsRef.current.forEach(id => {
      const e = viewer.entities.getById(id); if (e) viewer.entities.remove(e);
    });
    marketEntityIdsRef.current = [];
    arcEntityIdsRef.current = [];

    // Dos interruptores legítimos para lo mismo: la marca clásica de la
    // leyenda (`visibleLayers`) y la capa de catálogo (`marketData`). Se pinta
    // si cualquiera de los dos está encendido, así que el catálogo deja de ser
    // un botón muerto sin romper la leyenda de marcas.
    const marketsOn =
      (visibleLayers ? visibleLayers.has("markets") : true) ||
      (envLayers ? envLayers.has("marketData") : false);
    if (!marketsOn) return;

    HOTSPOT_DATA.forEach((spot, idx) => {
      const entityId = `market-${idx}`;
      const tacticalColor = TACTICAL_COLORS[spot.type] || spot.color;
      viewer.entities.add({
        id: entityId,
        position: Cartesian3.fromDegrees(spot.lon, spot.lat, 0),
        point: {
          pixelSize: 8 + spot.intensity * 12,
          color: hexToColor(tacticalColor, 0.85),
          outlineColor: hexToColor(tacticalColor, 0.4),
          outlineWidth: 3,
          scaleByDistance: new NearFarScalar(1e6, 1.2, 1e8, 0.4),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: spot.name, font: "11px monospace",
          fillColor: Color.fromCssColorString(tacticalColor),
          outlineColor: Color.BLACK, outlineWidth: 2, style: 2,
          verticalOrigin: VerticalOrigin.BOTTOM,
          horizontalOrigin: HorizontalOrigin.CENTER,
          pixelOffset: new Cartesian2(0, -14),
          scaleByDistance: new NearFarScalar(1e6, 1, 1e8, 0.3),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: { hotspotIndex: idx } as PlainEntityProperties,
      });
      marketEntityIdsRef.current.push(entityId);
    });

    ARC_PAIRS.forEach(([a, b], arcIdx) => {
      if (!HOTSPOT_DATA[requirePresent(a)] || !HOTSPOT_DATA[requirePresent(b)]) return;
      const start = HOTSPOT_DATA[requirePresent(a)], end = HOTSPOT_DATA[requirePresent(b)];
      const arcPoints: Cartesian3[] = [];
      for (let i = 0; i <= 50; i++) {
        const t = i / 50;
        arcPoints.push(Cartesian3.fromDegrees(
          requirePresent(start).lon + (requirePresent(end).lon - requirePresent(start).lon) * t,
          requirePresent(start).lat + (requirePresent(end).lat - requirePresent(start).lat) * t,
          Math.sin(t * Math.PI) * 500000
        ));
      }
      const arcId = `arc-${arcIdx}`;
      viewer.entities.add({
        id: arcId,
        polyline: {
          positions: arcPoints, width: 1.5,
          material: new PolylineGlowMaterialProperty({ glowPower: 0.3, color: Color.fromCssColorString("#FFD700").withAlpha(0.3) }),
        },
      });
      arcEntityIdsRef.current.push(arcId);
    });
  }, [visibleLayers, envLayers]);

  // Sighting entities
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    sightingEntityIdsRef.current.forEach((id) => {
      const entity = viewer.entities.getById(id);
      if (entity) viewer.entities.remove(entity);
    });
    sightingEntityIdsRef.current = [];

    sightings.forEach((s) => {
      if (s.lat == null || s.lon == null) return;
      const cat = (s.category as string) || "uap";
      if (visibleLayers) {
        if ((cat === "uap" || cat === "ufo") && !visibleLayers.has("uap")) return;
        if (cat === "cryptozoology" && !visibleLayers.has("cryptozoo")) return;
      }
      const colorHex = TACTICAL_COLORS[cat] || "#00FF41";
      const size = SEVERITY_SIZE[s.severity || "signal"] || 6;
      const entityId = `sighting-${s.id}`;
      viewer.entities.add({
        id: entityId,
        position: Cartesian3.fromDegrees(s.lon, s.lat, 0),
        point: {
          pixelSize: size,
          color: hexToColor(colorHex, 0.9),
          outlineColor: hexToColor(colorHex, 0.3),
          outlineWidth: size * 0.6,
          scaleByDistance: new NearFarScalar(1e6, 1.4, 1e8, 0.5),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: `${cat === "cryptozoology" ? "🦎" : cat === "ufo" ? "🛸" : "◉"} ${s.location?.split(",")[0] || ""}`,
          font: "10px monospace", fillColor: hexToColor(colorHex, 0.9),
          outlineColor: Color.BLACK, outlineWidth: 2, style: 2,
          verticalOrigin: VerticalOrigin.BOTTOM,
          horizontalOrigin: HorizontalOrigin.CENTER,
          pixelOffset: new Cartesian2(0, -12),
          scaleByDistance: new NearFarScalar(1e6, 0.9, 1e8, 0.2),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: {
          sightingData: JSON.stringify({
            lat: s.lat, lon: s.lon, location: s.location, description: s.description,
            type: s.type, severity: s.severity, source: s.source, category: s.category,
            date_reported: s.date_reported,
          }),
        } satisfies PlainEntityProperties,
      });
      sightingEntityIdsRef.current.push(entityId);
    });
  }, [sightings, visibleLayers]);

  // Fly-to
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed() || !flyTo) return;
    viewer.camera.flyTo({
      destination: Cartesian3.fromDegrees(flyTo.lon, flyTo.lat, flyTo.alt),
      orientation: { heading: CesiumMath.toRadians(0), pitch: CesiumMath.toRadians(-90), roll: 0 },
      duration: 1.5,
    });
  }, [flyTo]);

  // Air Traffic layer — aircraft markers from OpenSky Network
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    
    const active = envLayers ?? new Set<EnvLayerKey>();
    if (!active.has("airTraffic")) {
      // Clean up if layer disabled
      flightEntityIdsRef.current.forEach(id => {
        const e = viewer.entities.getById(id);
        if (e) viewer.entities.remove(e);
      });
      flightEntityIdsRef.current = [];
      return;
    }

    // Remove old entities
    flightEntityIdsRef.current.forEach(id => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });
    flightEntityIdsRef.current = [];

    // Dos canales, un icono: el color es la banda de altitud y la forma es el
    // tipo de vuelo inferido. El halo claro del SVG sigue haciendo legible
    // cualquiera de las dos sobre el mapamundi.
    // Add flight markers
    // `!latitude` descartaba los aviones en el ecuador y en el meridiano de
    // Greenwich: un vuelo sobre el golfo de Guinea desaparecía del mapa.
    const flightGroups = clusterGeoMarkers(
      flights
        .filter((flight) => flight.latitude !== null && flight.longitude !== null)
        .map((flight, index) => ({
          id: `flight-${index}`,
          index,
          lat: requirePresent(flight.latitude),
          lon: requirePresent(flight.longitude),
          flight,
        }))
        .filter((entry) => Number.isFinite(requirePresent(entry.lat)) && Number.isFinite(entry.lon)),
      // Sin agrupador: cada vuelo conserva su marca y su etiqueta a cualquier
      // zoom; agruparlo dejaba el indicativo detrás de un «40 aeronaves».
      0,
    );

    let flightModelsUsed = 0;
    flightGroups.forEach((group) => {
      if (group.kind === "cluster") {
        const entityId = `flight-cluster-${group.id}`;
        const averageAltitude =
          group.items.reduce((total, item) => total + item.flight.altitude, 0) / group.items.length;
        viewer.entities.add(clusterMarkerOptions({
          id: entityId,
          lat: group.lat,
          lon: group.lon,
          count: group.items.length,
          color: "#38BDF8",
          type: "flight",
          payload: {
            type: "aircraft",
            source: "ADSB.lol",
            category: "aircraft",
            description:
              `${group.items.length} aeronaves en esta zona · altitud media ${Math.round(averageAltitude)} m` +
              ` · ${requirePresent(group.items[0]).flight.callsign || requirePresent(group.items[0]).flight.icao24} y otros`,
          },
        }));
        flightEntityIdsRef.current.push(entityId);
        return;
      }

      const flight = group.item.flight;
      const i = group.item.index;
      const band = altitudeBand(flight.altitude);
      const role = aircraftRole(flight);
      const entityId = `flight-${i}`;
      const payload = eventPayload({
        lat: requirePresent(flight.latitude), lon: requirePresent(flight.longitude), location: flight.callsign || flight.icao24,
        description: `${flight.aircraftType ? `${flight.aircraftType} · ` : ""}${Math.round(flight.altitude)} m · ${band.label} · ${ROLE_LABELS[role]} · ${Math.round(flight.velocity)} m/s · heading ${Math.round(flight.heading)}°`,
        type: "aircraft", severity: "low", source: "ADSB.lol", category: "aircraft",
        date_reported: flight.timestamp || "LIVE", reliability: "ADS-B telemetry",
      });
      viewer.entities.add({
        id: entityId,
        position: Cartesian3.fromDegrees(requirePresent(flight.longitude), requirePresent(flight.latitude), flight.altitude),
        billboard: {
          // 32 px y con el desvanecido más tardío: a 26 px y con el factor 0,3
          // el avión se quedaba en un punto de 8 px en cuanto alejabas la cámara.
          image: aircraftMarkerIcon(flight.aircraftCategory, band.color, role), width: 32, height: 32,
          rotation: -CesiumMath.toRadians(normalizedTrack(flight.heading)),
          scaleByDistance: new NearFarScalar(5e5, 1.35, 1.2e7, 0.55),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          // El icono se retira cuando entra el modelo 3D (ver más abajo).
          distanceDisplayCondition: new DistanceDisplayCondition(FLIGHT_MODEL_RANGE_M, Number.POSITIVE_INFINITY),
        },
        properties: payload,
        label: {
          // El indicativo vacío dejaba una etiqueta en blanco; el hex es lo que
          // el transpondedor siempre manda.
          text: flight.callsign || flight.icao24,
          font: "600 10px monospace",
          fillColor: hexToColor(band.color, 0.95),
          outlineColor: Color.BLACK,
          outlineWidth: 3,
          style: 2,
          verticalOrigin: VerticalOrigin.BOTTOM,
          horizontalOrigin: HorizontalOrigin.CENTER,
          pixelOffset: new Cartesian2(0, -17),
          // Antes moría a 5 000 km de cámara (escala 0,1): justo la vista en la
          // que se mira una capa de tráfico aéreo. Ahora aguanta hasta 20 000 km.
          scaleByDistance: new NearFarScalar(5e5, 1.0, 2e7, 0.42),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
      flightEntityIdsRef.current.push(entityId);

      // De cerca, geometría real en vez de pegatina. Las dos entidades existen
      // siempre y se relevan por distancia (`distanceDisplayCondition`), así que
      // hacer zoom no reconstruye la capa. El tope protege la GPU: el resto de
      // contactos se queda con el icono.
      if (flightModelsUsed < FLIGHT_MODEL_LIMIT) {
        const modelId = `flight-model-${i}`;
        const modelPosition = Cartesian3.fromDegrees(
          requirePresent(flight.longitude),
          requirePresent(flight.latitude),
          Math.max(0, flight.altitude),
        );
        viewer.entities.add({
          id: modelId,
          position: modelPosition,
          // El morro del glTF es +Z y Cesium lo gira a +X (este), así que el
          // rumbo del ADS-B —que se mide desde el norte— entra por
          // `modelHeadingRadians`, que ya resta el cuarto de vuelta.
          orientation: Transforms.headingPitchRollQuaternion(
            modelPosition,
            new HeadingPitchRoll(modelHeadingRadians(flight.heading), 0, 0),
          ),
          model: {
            uri: TRANSPORT_MODELS[flightModelKind(flight)].url,
            minimumPixelSize: 20,
            maximumScale: FLIGHT_MODEL_MAX_SCALE,
            // Escala adaptativa por altura de cámara: Cesium evalúa este callback en cada fotograma con
            // el visor vivo, así que el avión se reescala al acercarse en vez de
            // quedarse con la escala del momento en que se creó la entidad.
            scale: new CallbackProperty(
              () =>
                modelScale(
                  flightModelKind(flight),
                  viewer.camera.positionCartographic?.height ?? 0,
                  viewer.scene.canvas.clientHeight,
                ),
              false,
            ),
            distanceDisplayCondition: new DistanceDisplayCondition(0, FLIGHT_MODEL_RANGE_M),
          },
          properties: { ...payload },
        });
        flightEntityIdsRef.current.push(modelId);
        flightModelsUsed += 1;
      }
    });
  }, [flights, envLayers, lodCell]);

  // Marine Traffic layer — ship markers from VesselFinder
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    const active = envLayers ?? new Set<EnvLayerKey>();
    if (!active.has("marineTraffic")) {
      // Clean up if layer disabled
      shipEntityIdsRef.current.forEach(id => {
        const e = viewer.entities.getById(id);
        if (e) viewer.entities.remove(e);
      });
      shipEntityIdsRef.current = [];
      return;
    }

    // Remove old entities
    shipEntityIdsRef.current.forEach(id => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });
    shipEntityIdsRef.current = [];

    // Add ship markers
    let shipModelsUsed = 0;
    const shipGroups = clusterGeoMarkers(
      ships
        .map((ship, index) => ({
          id: `ship-${index}`,
          index,
          lat: ship.latitude,
          lon: ship.longitude,
          ship,
        }))
        .filter((entry) => Number.isFinite(entry.lat) && Number.isFinite(entry.lon)),
        // Sin agrupador: cada barco conserva su nombre y su marca a cualquier zoom:
        // en un puerto, agruparlos escondía qué barco era cada uno.
        0,
    );

    shipGroups.forEach((group) => {
      if (group.kind === "cluster") {
        const entityId = `ship-cluster-${group.id}`;
        viewer.entities.add(clusterMarkerOptions({
          id: entityId,
          lat: group.lat,
          lon: group.lon,
          count: group.items.length,
          color: "#FFD700",
          type: "ship",
          payload: {
            type: "ship",
            source: "VesselFinder / AIS",
            category: "logistics",
            description: `${group.items.length} buques en esta zona · ${requirePresent(group.items[0]).ship.name || requirePresent(group.items[0]).ship.type} y otros`,
          },
        }));
        shipEntityIdsRef.current.push(entityId);
        return;
      }

      const ship = group.item.ship;
      const i = group.item.index;
      const entityId = `ship-${i}`;
      const payload = eventPayload({
        lat: ship.latitude, lon: ship.longitude, location: ship.name || ship.mmsi,
        description: `${ship.type} · ${ship.speed} kn · destination ${ship.destination || "unknown"}`,
        type: "ship", severity: "low", source: "VesselFinder / AIS", category: "logistics",
        date_reported: ship.timestamp || "LIVE", reliability: "AIS telemetry",
      });
      viewer.entities.add({
        id: entityId,
        position: Cartesian3.fromDegrees(ship.longitude, ship.latitude, 0),
        billboard: {
          image: markerIcon("ship", "#FFD700"), width: 23, height: 23,
          rotation: -CesiumMath.toRadians(normalizedTrack(ship.heading)),
          scaleByDistance: new NearFarScalar(1e6, 1.5, 1e8, 0.3),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          distanceDisplayCondition: new DistanceDisplayCondition(SHIP_MODEL_RANGE_M, Number.POSITIVE_INFINITY),
        },
        properties: payload,
        label: {
          text: `${ship.name || ship.type}`,
          font: "8px monospace",
          fillColor: hexToColor("#38BDF8", 0.8),
          outlineColor: Color.BLACK,
          outlineWidth: 1,
          style: 2,
          verticalOrigin: VerticalOrigin.BOTTOM,
          horizontalOrigin: HorizontalOrigin.CENTER,
          pixelOffset: new Cartesian2(0, -8),
          scaleByDistance: new NearFarScalar(1e5, 0.8, 5e6, 0.1),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
      shipEntityIdsRef.current.push(entityId);

      // Igual que en los vuelos: el casco 3D entra cuando la cámara baja de
      // SHIP_MODEL_RANGE_M y el icono se retira. Con tope, porque un puerto con
      // cien buques son cien modelos encima de la misma tesela.
      if (shipModelsUsed < SHIP_MODEL_LIMIT) {
        const modelId = `ship-model-${i}`;
        const modelPosition = Cartesian3.fromDegrees(ship.longitude, ship.latitude, 0);
        viewer.entities.add({
          id: modelId,
          position: modelPosition,
          orientation: Transforms.headingPitchRollQuaternion(
            modelPosition,
            new HeadingPitchRoll(modelHeadingRadians(ship.heading), 0, 0),
          ),
          model: {
            uri: TRANSPORT_MODELS[shipModelKind(ship)].url,
            minimumPixelSize: 18,
            maximumScale: SHIP_MODEL_MAX_SCALE,
            // Escala adaptativa por altura de cámara: el casco cambia de tamaño con la altura de cámara
            // para leerse a 1 500 km sin convertirse en una pieza de kilómetros.
            scale: new CallbackProperty(
              () =>
                modelScale(
                  shipModelKind(ship),
                  viewer.camera.positionCartographic?.height ?? 0,
                  viewer.scene.canvas.clientHeight,
                ),
              false,
            ),
            distanceDisplayCondition: new DistanceDisplayCondition(0, SHIP_MODEL_RANGE_M),
          },
          properties: { ...payload },
        });
        shipEntityIdsRef.current.push(modelId);
        shipModelsUsed += 1;
      }
    });
  }, [ships, envLayers, lodCell]);

  // Booleano, no el array: `cables` por defecto es `[]` nuevo en cada render,
  // así que usarlo como dependencia reconstruiría los ~250 marcadores
  // estáticos en cada pasada. Un primitivo sólo cambia cuando de verdad
  // llegan (o se pierden) los datos de TeleGeography.
  const hasLiveCables = cables.length > 0;

  // Conflicts + strategic infrastructure (static registries, Liveuamap-style)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    const active = envLayers ?? new Set<EnvLayerKey>();

    staticEntityIdsRef.current.forEach((id) => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });
    staticEntityIdsRef.current = [];

    /** Una entrada del catálogo fijo, con lo necesario para agruparse por zoom. */
    type StaticPoint = MapLabelPoint & {
      color: string;
      size: number;
      payload?: (Record<string, unknown>) | undefined;
    };

    // Los puntos no se pintan aqui: se acumulan y `paintPoints` decide cuantos
    // marcadores existen a la altura actual de la camara. Con las cinco capas
    // estrategicas encendidas son 197 etiquetas a la vez, y a 20 000 km eso es
    // una mancha de texto sobre el globo entero.
    const points: StaticPoint[] = [];
    const addPoint = (
      id: string, lat: number, lon: number, color: string, icon: string, name: string,
      size: number, payload?: (Record<string, unknown>) | undefined,
    ) => {
      points.push({ id, lat, lon, color, icon, name, size, payload });
    };

    if (active.has("conflictZones")) {
      CONFLICT_ZONES.forEach((c) => {
        addPoint(
          `conflict-${c.id}`, c.lat, c.lon, CONFLICT_COLORS[c.category],
          CONFLICT_ICONS[c.category], c.name,
          7 + c.intensity * 7,
          {
            lat: c.lat, lon: c.lon, location: `${c.name} — ${c.country}`,
            description: `${c.brief} · Reliability ${c.reliability}%`,
            type: c.category, severity: c.intensity > 0.8 ? "critical" : "high",
            source: c.source, category: "conflict", date_reported: "live",
          },
        );
      });
    }

    if (active.has("chokepoints")) {
      CHOKEPOINTS.forEach((p) =>
        addPoint(`choke-${p.id}`, p.lat, p.lon, "#ea580c", "⚓", p.name, 8, {
          lat: p.lat, lon: p.lon, location: p.name, description: p.detail,
          type: "chokepoint", severity: "medium", source: "WorldMonitor registry",
          category: "logistics", date_reported: "static",
        }),
      );
    }
    if (active.has("nuclearSites")) {
      NUCLEAR_SITES.forEach((p) =>
        addPoint(`nuke-${p.id}`, p.lat, p.lon, "#7c3aed", "☢️", p.name, 8, {
          lat: p.lat, lon: p.lon, location: p.name, description: p.detail,
          type: "nuclear", severity: "high", source: "WorldMonitor registry",
          category: "geopolitical", date_reported: "static",
        }),
      );
    }
    if (active.has("gammaIrradiators")) {
      // Un irradiador no es un reactor: no hay riesgo de criticidad, pero sí
      // material radiactivo de categoría IV y un uso industrial que explica la
      // mitad de los implantes y alimentos esterilizados del país. La ficha
      // dice qué es y a qué distancia quedaba el topónimo que declara la IAEA.
      GAMMA_IRRADIATORS.forEach((p) =>
        addPoint(`gamma-${p.id}`, p.lat, p.lon, "#f59e0b", "☢", p.city, 7, {
          lat: p.lat, lon: p.lon, location: `${p.city} — ${p.country}`,
          description:
            `Industrial gamma irradiation facility (IAEA DIIF). ` +
            `Sterilises medical devices and treats food; cobalt-60 source, no reactor.` +
            (p.declaredKm !== null ? ` Verified ${p.declaredKm} km from the IAEA place name.` : ""),
          type: "gamma", severity: "medium", source: "IAEA DIIF / OpenStreetMap",
          category: "infrastructure", date_reported: "static",
        }),
      );
    }

    if (active.has("militaryBases")) {
      MILITARY_BASES.forEach((p) =>
        addPoint(`mil-${p.id}`, p.lat, p.lon, "#94a3b8", "🛡️", p.name, 7, {
          lat: p.lat, lon: p.lon, location: p.name, description: p.detail,
          type: "military", severity: "medium", source: "WorldMonitor registry",
          category: "geopolitical", date_reported: "static",
        }),
      );
    }
    if (active.has("economicCenters")) {
      ECONOMIC_CENTERS.forEach((p) =>
        addPoint(`eco-${p.id}`, p.lat, p.lon, "#10b981", "💹", p.name, 7, {
          lat: p.lat, lon: p.lon, location: p.name, description: p.detail,
          type: "market", severity: "low", source: "WorldMonitor registry",
          category: "finance", date_reported: "static",
        }),
      );
    }

    const addLine = (id: string, path: [number, number][], color: string, name: string) => {
      viewer.entities.add({
        id,
        polyline: {
          positions: path.map(([lon, lat]) => Cartesian3.fromDegrees(lon, lat, 20000)),
          width: 2,
          material: new PolylineGlowMaterialProperty({
            glowPower: 0.25,
            color: Color.fromCssColorString(color).withAlpha(0.6),
          }),
        },
        properties: { cableName: name } as PlainEntityProperties,
      });
      staticEntityIdsRef.current.push(id);
    };

    // El catálogo estático sólo rellena el hueco cuando TeleGeography no
    // responde. Con la geometría real cargada, pintar encima 27 rutas
    // esquemáticas duplicaba la capa y falseaba los trazados.
    if (active.has("underseaCables") && !hasLiveCables) {
      UNDERSEA_CABLES.forEach((c) => addLine(`cable-${c.id}`, c.path, "#0891b2", c.name));
    }
    if (active.has("pipelines")) {
      PIPELINES.forEach((p) => addLine(`pipe-${p.id}`, p.path, "#ca8a04", p.name));
    }

    let pointIds: string[] = [];
    let paintedCell = Number.NaN;

    /**
     * Pinta los puntos del catálogo para la altura actual de la cámara.
     *
     * Agrupa por celdas de tamaño creciente con la distancia (`clusterCellDegrees`)
     * y sólo repinta cuando el zoom cruza un escalón: `paintedCell` guarda el
     * último y así un arrastre o un giro no reconstruyen 197 entidades por
     * fotograma. Un grupo se pinta como un punto con su cuenta y, al pulsarlo,
     * abre la ficha con los nombres de sus miembros.
     */
    const paintPoints = () => {
      if (viewer.isDestroyed()) return;
      const cell = clusterCellDegrees(viewer.camera.positionCartographic?.height ?? 0);
      if (cell === paintedCell) return;
      paintedCell = cell;

      pointIds.forEach((id) => {
        const e = viewer.entities.getById(id);
        if (e) viewer.entities.remove(e);
      });
      pointIds = [];

      const drawLabel = (color: string, text: string) => ({
        text,
        font: "10px monospace",
        fillColor: hexToColor(color, 0.95),
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        style: 2,
        verticalOrigin: VerticalOrigin.BOTTOM,
        horizontalOrigin: HorizontalOrigin.CENTER,
        pixelOffset: new Cartesian2(0, -12),
        scaleByDistance: new NearFarScalar(1e6, 0.9, 1e8, 0.2),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });

      for (const group of clusterMapLabels(points, cell)) {
        if (group.kind === "point") {
          const { id, lat, lon, color, icon, name, size, payload } = group.point;
          viewer.entities.add({
            id,
            position: Cartesian3.fromDegrees(lon, lat, 0),
            point: {
              pixelSize: size,
              color: hexToColor(color, 0.9),
              outlineColor: hexToColor(color, 0.35),
              outlineWidth: 4,
              scaleByDistance: new NearFarScalar(1e6, 1.3, 1e8, 0.45),
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
            label: drawLabel(color, `${icon} ${name}`),
            ...(payload ? {properties: { sightingData: JSON.stringify(payload) } as PlainEntityProperties} : {}),
          });
          pointIds.push(id);
          continue;
        }

        // Grupo: gana el color y el icono de la capa mayoritaria, y la etiqueta
        // pasa a ser la cuenta, que es el dato que cabe a este zoom.
        const { members } = group;
        const weight = new Map<string, { color: string; icon: string; count: number }>();
        for (const member of members) {
          const entry = weight.get(member.icon);
          if (entry) entry.count += 1;
          else weight.set(member.icon, { color: member.color, icon: member.icon, count: 1 });
        }
        const dominant = [...weight.values()].sort((a, b) => b.count - a.count)[0];
        const icon = weight.size === 1 ? requirePresent(dominant).icon : "◈";
        const base = members.find((member) => member.payload)?.payload ?? {};
        const names = members.slice(0, 5).map((member) => member.name).join(" · ");
        const extra = members.length > 5 ? ` · y ${members.length - 5} más` : "";

        viewer.entities.add({
          id: group.id,
          position: Cartesian3.fromDegrees(group.lon, group.lat, 0),
          point: {
            pixelSize: Math.min(18, 9 + Math.log2(members.length) * 2),
            color: hexToColor(requirePresent(dominant).color, 0.85),
            outlineColor: hexToColor(requirePresent(dominant).color, 0.35),
            outlineWidth: 5,
            scaleByDistance: new NearFarScalar(1e6, 1.2, 1e8, 0.55),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: drawLabel(requirePresent(dominant).color, `${icon} ${members.length}`),
          properties: {
            sightingData: JSON.stringify({
              ...base,
              lat: group.lat,
              lon: group.lon,
              location: `${members.length} sitios agrupados`,
              description: `${names}${extra} · Acerca el globo para abrirlos uno a uno.`,
              type: weight.size === 1 ? (base["type"] ?? "cluster") : "cluster",
            }),
          } as PlainEntityProperties,
        });
        pointIds.push(group.id);
      }
    };

    repaintStaticRef.current = paintPoints;
    paintPoints();

    // Los puntos se pintan por celda y no viven en `staticEntityIdsRef` (que es
    // de las líneas): sin retirarlos aquí, la siguiente pasada intentaría crear
    // ids que ya existen y Cesium lanza «an entity with id … already exists».
    return () => {
      repaintStaticRef.current = null;
      if (viewer.isDestroyed()) return;
      pointIds.forEach((id) => {
        const e = viewer.entities.getById(id);
        if (e) viewer.entities.remove(e);
      });
      pointIds = [];
    };
  }, [envLayers, hasLiveCables]);

  // Orbital surveillance — propagated TLEs
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    satEntityIdsRef.current.forEach((id) => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });
    satEntityIdsRef.current = [];

    // Mismo caso que los sismos: el conector se apaga al desactivar la capa,
    // pero las posiciones ya propagadas seguían en pantalla hasta el siguiente
    // refresco. La guarda lo hace inmediato.
    if (envLayers && !envLayers.has("satellites")) return;

    satellites.forEach((s) => {
      if (!Number.isFinite(s.lat) || !Number.isFinite(s.lon)) return;
      const entityId = `satellite-${s.id}`;
      viewer.entities.add({
        id: entityId,
        position: Cartesian3.fromDegrees(s.lon, s.lat, Math.max(0, s.altKm) * 1000),
        billboard: {
          image: markerIcon("satellite", "#69AF00"), width: 20, height: 20,
          scaleByDistance: new NearFarScalar(1e6, 1.4, 1e8, 0.5),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: eventPayload({
          lat: s.lat, lon: s.lon, location: s.name,
          description: `Orbital altitude ${s.altKm.toFixed(0)} km`, type: "satellite", severity: "low",
          source: "CelesTrak", category: "intel", date_reported: "LIVE", reliability: "TLE propagation",
        }),
        label: {
          text: s.name,
          font: "8px monospace",
          fillColor: hexToColor("#c4b5fd", 0.85),
          outlineColor: Color.BLACK,
          outlineWidth: 2,
          style: 2,
          verticalOrigin: VerticalOrigin.BOTTOM,
          pixelOffset: new Cartesian2(0, -8),
          scaleByDistance: new NearFarScalar(1e6, 0.7, 3e7, 0.1),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
      satEntityIdsRef.current.push(entityId);
    });
  }, [satellites, envLayers]);

  // Internet outages (IODA)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    outageEntityIdsRef.current.forEach((id) => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });
    outageEntityIdsRef.current = [];

    outages.forEach((o) => {
      const entityId = `outage-${o.code}`;
      viewer.entities.add({
        id: entityId,
        position: Cartesian3.fromDegrees(o.lon, o.lat, 0),
        ellipse: {
          semiMajorAxis: 260000,
          semiMinorAxis: 260000,
          material: hexToColor("#dc2626", 0.15),
          outline: true,
          outlineColor: hexToColor("#dc2626", 0.6),
          height: 0,
        },
        label: {
          text: `📡 ${o.name} (${o.events})`,
          font: "10px monospace",
          fillColor: hexToColor("#fca5a5", 0.95),
          outlineColor: Color.BLACK,
          outlineWidth: 2,
          style: 2,
          verticalOrigin: VerticalOrigin.BOTTOM,
          pixelOffset: new Cartesian2(0, -10),
          scaleByDistance: new NearFarScalar(1e6, 0.9, 1e8, 0.2),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: {
          sightingData: JSON.stringify({
            lat: o.lat, lon: o.lon, location: o.name,
            description: `${o.events} internet disruption events in the last 24h`,
            type: "outage", severity: "medium", source: "IODA / Georgia Tech",
            category: "intel", date_reported: "24h",
          }),
        } satisfies PlainEntityProperties,
      });
      outageEntityIdsRef.current.push(entityId);
    });
  }, [outages]);

  /**
   * Radar animado de RainViewer: una capa por fotograma de las últimas 2 h.
   *
   * Un radar de verdad no es una foto: es una secuencia, y lo que se lee en
   * ella es hacia dónde va la lluvia. RainViewer publica un compuesto cada 10
   * minutos, así que se monta una `ImageryLayer` por instante y se alterna cuál
   * está visible —sólo una a la vez, que es como lo hacen Windy y
   * earth.nullschool—. Las capas ocultas no piden teselas: la caché de texturas
   * sólo crece con los fotogramas que ya se han visto.
   *
   * El reloj lo publica el propio visor (`radarTime`) y la opacidad la mueve el
   * control de la esquina, que es lo único que el visitante necesita para
   * comparar el radar con el mapa de debajo.
   */
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    const active = (envLayers ?? new Set<EnvLayerKey>()).has("precipitation");

    const clearRadar = () => {
      radarLayersRef.current.forEach((layer) => {
        try { viewer.imageryLayers.remove(layer, true); } catch { /* noop */ }
      });
      radarLayersRef.current = [];
      rainLayerRef.current = null;
      rainUrlRef.current = null;
    };

    clearRadar();
    setRadarTime(null);
    if (!active) return;

    const frames = radarFrames.length
      ? radarFrames
      : rainTileUrl
        ? [{ time: Math.floor(Date.now() / 1000), url: rainTileUrl }]
        : [];
    if (!frames.length) return;

    const layers: ImageryLayer[] = [];
    frames.forEach((frame, index) => {
      try {
        const layer = viewer.imageryLayers.addImageryProvider(
          new UrlTemplateImageryProvider({
            url: frame.url,
            // RainViewer sirve radar hasta el nivel 7 (su documentación: «Maximum
            // zoom level is 7»). Del 8 en adelante devuelve una tesela con el
            // texto «Zoom level not supported» en vez de un error: al acercar la
            // cámara, ese texto se plantaba encima del globo como si fuera una
            // capa. Declarando el tope real, Cesium amplía la última tesela válida
            // y nunca pide la que no existe.
            maximumLevel: 7,
            minimumLevel: 0,
            credit: "RainViewer",
          }),
        );
        // Los números viven en `globe-visuals.ts` con variantes (`suave`,
        // `equilibrado`, `contraste`). El brillo nunca sube de 1 porque quema
        // los ecos a blanco (medido sobre tesela: 34 % de píxeles saturados con
        // 1,1 frente al 18 % de la fuente).
        layer.alpha = radarOpacityRef.current;
        layer.saturation = DEFAULT_RADAR_PRESET.saturation;
        layer.brightness = DEFAULT_RADAR_PRESET.brightness;
        layer.show = index === frames.length - 1;
        layers.push(layer);
      } catch (e) {
        console.warn("[CesiumGlobe] RainViewer layer failed:", e);
      }
    });

    radarLayersRef.current = layers;
    rainLayerRef.current = layers[layers.length - 1] ?? null;
    rainUrlRef.current = frames[frames.length - 1]?.url ?? null;
    setRadarTime(frames[frames.length - 1]?.time ?? null);

    if (layers.length < 2) return;

    let cursor = layers.length - 1;
    const timer = window.setInterval(() => {
      if (viewer.isDestroyed()) return;
      cursor = (cursor + 1) % layers.length;
      radarLayersRef.current.forEach((layer, index) => {
        layer.show = index === cursor;
      });
      setRadarTime(frames[cursor]?.time ?? null);
    }, RADAR_FRAME_MS);
    return () => window.clearInterval(timer);
  }, [radarFrames, rainTileUrl, envLayers]);

  /** La opacidad del radar se aplica a los fotogramas ya montados. */
  useEffect(() => {
    radarOpacityRef.current = radarOpacity;
    radarLayersRef.current.forEach((layer) => {
      layer.alpha = radarOpacity;
    });
  }, [radarOpacity]);


  /**
   * Envolturas de la atmósfera: cuatro cascarones translúcidos que sólo existen
   * cuando se mira el planeta desde fuera.
   *
   * Son geometría, no teselas, así que no gastan caché de texturas ni compiten
   * con los rásters. Las alturas van exageradas (ver `atmosphere-shells.ts`) y
   * el relleno es tan tenue que no tiñe el satélite: lo que se ve es el anillo
   * de cada capa en el limbo del planeta, la escalera de la atmósfera.
   */
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    shellEntityIdsRef.current.forEach((id) => {
      const entity = viewer.entities.getById(id);
      if (entity) viewer.entities.remove(entity);
    });
    shellEntityIdsRef.current = [];
    shellEntitiesRef.current = [];

    if (!(envLayers ?? new Set<EnvLayerKey>()).has("atmosphericShells")) return;

    ATMOSPHERE_SHELLS.forEach((shell, index) => {
      const radius = shellRadiusM(shell);
      const id = `atmosphere-shell-${shell.id}`;
      const base = Color.fromCssColorString(shell.color);
      // Sólo desde fuera: de cerca se comen la imagen sin aportar nada. El
      // encendido lo gobierna `syncWorldDetail` al moverse la cámara.
      const entity = viewer.entities.add({
        id,
        show: (viewer.camera.positionCartographic?.height ?? 0) > SHELLS_VISIBLE_ABOVE_M,
        ellipsoid: {
          radii: new Cartesian3(radius, radius, radius),
          // Intensidad por variante; los alfas se componen entre cascarones.
          material: base.withAlpha(shellFill(DEFAULT_SHELL_PRESET, index)),
          fill: true,
          outline: true,
          outlineColor: base.withAlpha(DEFAULT_SHELL_PRESET.outlineAlpha),
          // Malla gruesa: un cascarón liso a esta escala no necesita más y así
          // no cuesta vértices que la GPU necesita para las teselas.
          slicePartitions: 32,
          stackPartitions: 18,
        },
      });
      shellEntityIdsRef.current.push(id);
      shellEntitiesRef.current.push(entity as unknown as { show: boolean });
    });
  }, [envLayers]);

  // Connector-driven vector layers: aurora mesh, FIRMS fires, submarine cables,
  // Bitcoin nodes, GDELT events and Open-Meteo surface vectors.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    const active = envLayers ?? new Set<EnvLayerKey>();

    connectorEntityIdsRef.current.forEach((id) => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });
    connectorEntityIdsRef.current = [];

    const track = (id: string) => connectorEntityIdsRef.current.push(id);

    // --- NOAA Ovation aurora mesh ---
    // La malla se dibuja para `solarActivity` y para `magnetosphere`: es la
    // huella ionosférica del óvalo auroral, y la segunda capa existe para verla
    // también con Kp bajo (la corona de `solarActivity` sólo aparece con Kp>3).
    if (active.has("solarActivity") || active.has("magnetosphere")) {
      auroraCells.forEach((c, i) => {
        const id = `aurora-cell-${i}`;
        const a = Math.min(0.5, c.probability / 140);
        viewer.entities.add({
          id,
          position: Cartesian3.fromDegrees(c.lon, c.lat, 120000),
          point: {
            pixelSize: 6 + c.probability / 18,
            color: hexToColor(c.probability > 45 ? "#7B2FFF" : "#00FFCC", a),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
        track(id);
      });
    }

    // --- NASA FIRMS thermal detections ---
    if (active.has("wildfires")) {
      // Medio millar de focos es lo que más ensuciaba la vista global: se
      // agrupan por celda y el grupo resume la confianza media de la celda.
      const fireGroups = clusterGeoMarkers(fires.slice(0, 500), lodCell);
      fireGroups.forEach((group) => {
        if (group.kind === "cluster") {
          const id = `firms-cluster-${group.id}`;
          const average = Math.round(
            group.items.reduce((total, item) => total + item.brightness, 0) / group.items.length,
          );
          viewer.entities.add(clusterMarkerOptions({
            id,
            lat: group.lat,
            lon: group.lon,
            count: group.items.length,
            color: "#FF8844",
            type: "fire",
            payload: {
              type: "fire",
              source: requirePresent(group.items[0]).source ?? "NASA FIRMS (VIIRS)",
              category: "conflict",
              severity: "high",
              description: `${group.items.length} focos térmicos en esta zona · brillo medio ${average} K`,
            },
          }));
          track(id);
          return;
        }

        const f = group.item;
        const id = `firms-${f.id}`;
        viewer.entities.add({
          id,
          position: Cartesian3.fromDegrees(f.lon, f.lat, 0),
          billboard: {
            image: markerIcon("fire", "#FF8844"), width: 22, height: 22,
            scaleByDistance: new NearFarScalar(1e6, 1.4, 1e8, 0.3),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          properties: {
            sightingData: JSON.stringify({
              lat: f.lat, lon: f.lon, location: "Active fire",
              description: `Brightness ${f.brightness} · confidence ${f.confidence}`,
              type: "fire", severity: "high", source: f.source ?? "NASA FIRMS (VIIRS)",
              category: "conflict", date_reported: "24h",
            }),
          } satisfies PlainEntityProperties,
        });
        track(id);
      });
    }

    // --- TeleGeography submarine cables ---
    if (active.has("underseaCables")) {
      cables.forEach((cable) => {
        cable.paths.forEach((path, si) => {
          if (path.length < 2) return;
          const id = `tg-cable-${cable.id}-${si}`;
          viewer.entities.add({
            id,
            polyline: {
              positions: path.map(([lon, lat]) => Cartesian3.fromDegrees(lon, lat, 15000)),
              width: 1.4,
              material: new PolylineGlowMaterialProperty({
                glowPower: 0.2,
                color: Color.fromCssColorString(cable.color || "#0891b2").withAlpha(0.55),
              }),
            },
            properties: { cableName: cable.name } as PlainEntityProperties,
          });
          track(id);
        });
      });
    }

    // --- Bitnodes Bitcoin nodes ---
    if (active.has("economicCenters")) {
      bitcoinNodes.forEach((n) => {
        const id = `btc-node-${n.id}`;
        viewer.entities.add({
          id,
          position: Cartesian3.fromDegrees(n.lon, n.lat, 0),
          billboard: {
            image: markerIcon("bitcoin", "#FFD700"), width: 18, height: 18,
            scaleByDistance: new NearFarScalar(1e6, 1.6, 1e8, 0.25),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          properties: eventPayload({
            lat: n.lat, lon: n.lon, location: n.country || "Bitcoin nodes",
            description: `${n.count} nodo${n.count === 1 ? "" : "s"} Bitcoin alcanzable${n.count === 1 ? "" : "s"} en ${n.country}. Recuento por país; la fuente no publica la posición de cada nodo.`,
            type: "bitcoin", severity: "low", source: "Blockchair", category: "finance",
            date_reported: "LIVE", reliability: "Recuento por país, no posición individual",
          }),
        });
        track(id);
      });
    }

    // --- GDELT geolocated news ---
    if (active.has("conflictZones") || active.has("internetOutages")) {
      const gdeltGroups = clusterGeoMarkers(gdeltEvents.slice(0, 100), lodCell);
      gdeltGroups.forEach((group) => {
        if (group.kind === "cluster") {
          const id = `gdelt-cluster-${group.id}`;
          viewer.entities.add(clusterMarkerOptions({
            id,
            lat: group.lat,
            lon: group.lon,
            count: group.items.length,
            color: "#69AF00",
            type: "news",
            payload: {
              type: "news",
              source: "GDELT",
              category: "intel",
              severity: "medium",
              description: `${group.items.length} noticias geolocalizadas en esta zona · ${requirePresent(group.items[0]).domain} y otros medios`,
            },
          }));
          track(id);
          return;
        }

        const g = group.item;
        const id = `gdelt-${g.id}`;
        viewer.entities.add({
          id,
          position: Cartesian3.fromDegrees(g.lon, g.lat, 0),
          billboard: {
            image: markerIcon("news", "#69AF00"), width: 21, height: 21,
            scaleByDistance: new NearFarScalar(1e6, 1.3, 1e8, 0.3),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          properties: {
            sightingData: JSON.stringify({
              lat: g.lat, lon: g.lon, location: g.title.slice(0, 90),
              description: g.url, type: "news", severity: "medium",
              source: `GDELT · ${g.domain}`, category: "intel", date_reported: "24h",
            }),
          } satisfies PlainEntityProperties,
        });
        track(id);
      });
    }

    // --- Conflictos en vivo (GDELT, últimas 48 h) ---
    // Las zonas curadas dicen dónde hay conflicto abierto; esto dice qué ha
    // pasado ahí hoy. Sólo se rotulan los sucesos con muertos: son los pocos
    // que se leen a escala global y los que no se pueden perder entre puntos.
    if (active.has("conflictZones")) {
      conflictEvents.slice(0, 120).forEach((event) => {
        const id = `conflict-live-${event.id}`;
        const color = event.severity === "HIGH" ? "#dc2626" : event.severity === "MEDIUM" ? "#f97316" : "#eab308";
        viewer.entities.add({
          id,
          position: Cartesian3.fromDegrees(event.lon, event.lat, 0),
          billboard: {
            image: markerIcon("conflict", color), width: 20, height: 20,
            scaleByDistance: new NearFarScalar(1e6, 1.3, 1e8, 0.4),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          ...(event.severity === "HIGH"
            ? {
                label: {
                  text: `⚔ ${CONFLICT_KIND_LABEL[event.kind]} · ${event.location}`.slice(0, 48),
                  font: "9px monospace",
                  fillColor: hexToColor("#fecaca", 0.95),
                  outlineColor: Color.BLACK,
                  outlineWidth: 2,
                  style: 2,
                  verticalOrigin: VerticalOrigin.BOTTOM,
                  pixelOffset: new Cartesian2(0, -10),
                  scaleByDistance: new NearFarScalar(1e6, 0.9, 1e8, 0.18),
                  disableDepthTestDistance: Number.POSITIVE_INFINITY,
                },
              }
            : {}),
          properties: {
            sightingData: JSON.stringify({
              lat: event.lat,
              lon: event.lon,
              location: `${CONFLICT_KIND_LABEL[event.kind]} · ${event.location}`,
              description: `${event.title} · ${event.url}`,
              type: "conflict",
              severity: event.severity === "HIGH" ? "critical" : event.severity === "MEDIUM" ? "high" : "medium",
              source: `GDELT · ${event.domain}`,
              category: "geopolitical",
              date_reported: event.date || "48h",
              reliability: "Titular geolocalizado por GDELT, no un parte oficial",
            }),
          } satisfies PlainEntityProperties,
        });
        track(id);
      });
    }

    // --- Open-Meteo surface wind / pressure ---
    if (active.has("wind") || active.has("isobars") || active.has("temperature") || active.has("humidity")) {
      surfaceWeather.forEach((p) => {
        const id = `surface-${p.id}`;
        const rad = ((p.windDirectionDeg ?? 0) * Math.PI) / 180;
        const len = 2 + Math.min(6, (p.windSpeedMs ?? 0) / 4);
        const endLat = p.lat + Math.cos(rad) * len * -0.5;
        const endLon = p.lon + Math.sin(rad) * len * -0.5;
        if (active.has("wind") && p.windSpeedMs !== null && p.windDirectionDeg !== null) viewer.entities.add({
          id,
          polyline: {
            positions: [
              Cartesian3.fromDegrees(p.lon, p.lat, 30000),
              Cartesian3.fromDegrees(endLon, endLat, 30000),
            ],
            width: 2,
            material: new PolylineGlowMaterialProperty({
              glowPower: 0.3,
              color: Color.fromCssColorString("#6EE7B7").withAlpha(0.8),
            }),
          },
        });
        track(id);
        const labelId = `${id}-label`;
        viewer.entities.add({
          id: labelId,
          position: Cartesian3.fromDegrees(p.lon, p.lat, 30000),
          label: {
            text: `${p.name}\n${surfaceReadingLines(p, active).join(" · ")}\nOpen-Meteo · ${p.time} UTC`,
            font: "9px monospace",
            fillColor: hexToColor("#A5B4FC", 0.9),
            outlineColor: Color.BLACK,
            outlineWidth: 2,
            style: 2,
            verticalOrigin: VerticalOrigin.BOTTOM,
            pixelOffset: new Cartesian2(0, -8),
            scaleByDistance: new NearFarScalar(1e6, 0.9, 1e8, 0.2),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
        track(labelId);
      });
    }
  }, [envLayers, auroraCells, fires, cables, bitcoinNodes, gdeltEvents, conflictEvents, surfaceWeather, lodCell]);

  /**
   * Rejilla ambiental: secado de la ropa, polen, estado del mar y nieve.
   *
   * Cada marcador lleva su medida y su fuente en la ficha, porque un «78 %» sin
   * decir de dónde sale es un número inventado. El color no decora: es la
   * lectura de la capa (verde = seca / baño tranquilo / poca nieve acumulada,
   * rojo = lluvia / bandera roja / polen muy alto).
   */
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    envGridEntityIdsRef.current.forEach((id) => {
      const entity = viewer.entities.getById(id);
      if (entity) viewer.entities.remove(entity);
    });
    envGridEntityIdsRef.current = [];

    const active = envLayers ?? new Set<EnvLayerKey>();
    const env = environment;
    if (!env) return;

    const add = (
      id: string,
      lat: number,
      lon: number,
      glyph: string,
      color: string,
      labelText: string,
      payload: Record<string, unknown>,
    ) => {
      viewer.entities.add({
        id,
        position: Cartesian3.fromDegrees(lon, lat, 20_000),
        billboard: {
          image: markerIcon(glyph, color), width: 18, height: 18,
          scaleByDistance: new NearFarScalar(1e6, 1.1, 1e8, 0.35),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: labelText,
          font: "9px monospace",
          fillColor: hexToColor(color, 0.95),
          outlineColor: Color.BLACK,
          outlineWidth: 2,
          style: 2,
          verticalOrigin: VerticalOrigin.BOTTOM,
          pixelOffset: new Cartesian2(0, -8),
          scaleByDistance: new NearFarScalar(1e6, 0.9, 1e8, 0.2),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: eventPayload({ lat, lon, category: "weather", ...payload }),
      });
      envGridEntityIdsRef.current.push(id);
    };

    if (active.has("dryingIndex")) {
      env.drying.forEach((point) => {
        const color = point.index >= 70 ? "#22c55e" : point.index >= 40 ? "#f59e0b" : "#ef4444";
        add(
          `drying-${point.id}`, point.lat, point.lon, "drying", color,
          `Secado ${point.index}%`,
          {
            location: `${point.name} · secado de la ropa`,
            description:
              `Índice de secado ${point.index}/100 con ${point.temperatureC.toFixed(1)} °C, ` +
              `${point.humidityPercent.toFixed(0)} % HR, viento ${point.windKmh.toFixed(0)} km/h y ` +
              `${point.precipitationMm.toFixed(1)} mm. ${point.index === 0 ? "No se seca: está lloviendo." : point.index >= 70 ? "Se seca sin problema." : point.index >= 40 ? "Se seca despacio." : "Casi no se seca."}`,
            type: "drying", severity: point.index >= 70 ? "low" : point.index >= 40 ? "medium" : "high",
            source: "Open-Meteo · previsión horaria", category: "weather",
            date_reported: point.time || "LIVE", reliability: "Modelo de previsión (no medida directa)",
          },
        );
      });
    }

    if (active.has("seaState")) {
      const colorOf = { verde: "#22c55e", amarilla: "#facc15", roja: "#ef4444" } as const;
      env.sea.forEach((point) => {
        add(
          `sea-${point.id}`, point.lat, point.lon, "sea", colorOf[point.flag],
          `${point.waveHeightM.toFixed(1)} m`,
          {
            location: `${point.name} · estado del mar`,
            description:
              `Ola ${point.waveHeightM.toFixed(2)} m` +
              `${point.swellHeightM !== null ? `, mar de fondo ${point.swellHeightM.toFixed(2)} m` : ""}` +
              `${point.seaTempC !== null ? `, agua ${point.seaTempC.toFixed(1)} °C` : ""}. ` +
              `Bandera ${point.flag} (deducida del oleaje, no del socorrista).`,
            type: "sea", severity: point.flag === "roja" ? "high" : point.flag === "amarilla" ? "medium" : "low",
            source: "Open-Meteo Marine · oleaje y mar de fondo", category: "weather",
            date_reported: point.time || "LIVE", reliability: "Modelo de oleaje",
          },
        );
      });
    }

    if (active.has("snowDepth")) {
      env.snow.forEach((point) => {
        const cm = point.snowDepthM * 100;
        const color = cm >= 50 ? "#e2e8f0" : cm >= 20 ? "#93c5fd" : cm > 0 ? "#60a5fa" : "#64748b";
        add(
          `snow-${point.id}`, point.lat, point.lon, "snow", color,
          `${cm.toFixed(0)} cm`,
          {
            location: `${point.name} · nieve`,
            description:
              `Espesor ${cm.toFixed(0)} cm, nevada ${point.snowfallCm.toFixed(1)} cm, ` +
              `${point.temperatureC.toFixed(1)} °C` +
              `${point.freezingLevelM !== null ? `, cota de nieve ≈ ${Math.round(point.freezingLevelM)} m (isoterma de 0 °C)` : ""}.`,
            type: "snow", severity: cm >= 20 ? "low" : "medium",
            source: "Open-Meteo · espesor e isoterma de 0 °C", category: "weather",
            date_reported: point.time || "LIVE", reliability: "Modelo de previsión",
          },
        );
      });
    }

    if (active.has("pollen")) {
      const colorOf = { 0: "#38bdf8", 1: "#facc15", 2: "#fb923c", 3: "#f43f5e" } as const;
      const labelOf = { 0: "bajo", 1: "moderado", 2: "alto", 3: "muy alto" } as const;
      env.pollen.forEach((point) => {
        add(
          `pollen-${point.id}`, point.lat, point.lon, "pollen", colorOf[point.level],
          `${point.dominant ?? "polen"} ${point.dominantGrains?.toFixed(0) ?? 0}/m³`,
          {
            location: `${point.name} · polen`,
            description:
              `${point.dominant ?? "Polen"}: ${point.dominantGrains?.toFixed(1) ?? 0} granos/m³ ` +
              `(nivel ${labelOf[point.level]}). CAMS Europe sólo publica estos recuentos en Europa.`,
            type: "pollen", severity: point.level >= 2 ? "high" : point.level === 1 ? "medium" : "low",
            source: "CAMS Europe vía Open-Meteo Air Quality", category: "weather",
            date_reported: point.time || "LIVE", reliability: "Modelo CAMS",
          },
        );
      });
    }
  }, [environment, envLayers]);

  // ISS — posición real de WhereTheISS.at, a su altitud, con la huella de
  // cobertura de la estación (~2 250 km de radio) para que se entienda qué ve.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    issEntityIdsRef.current.forEach((id) => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });
    issEntityIdsRef.current = [];

    const active = envLayers ?? new Set<EnvLayerKey>();
    if (!active.has("iss") || !iss) return;
    if (!Number.isFinite(iss.lat) || !Number.isFinite(iss.lon)) return;

    const id = "iss-station";
    viewer.entities.add({
      id,
      position: Cartesian3.fromDegrees(iss.lon, iss.lat, Math.max(0, iss.altKm) * 1000),
      ellipse: {
        semiMajorAxis: 2_250_000,
        semiMinorAxis: 2_250_000,
        material: hexToColor("#f472b6", 0.05),
        outline: true,
        outlineColor: hexToColor("#f472b6", 0.3),
        outlineWidth: 1,
        height: 0,
      },
      billboard: {
        image: markerIcon("iss", "#f472b6"), width: 26, height: 26,
        verticalOrigin: VerticalOrigin.CENTER,
        scaleByDistance: new NearFarScalar(1e6, 1.2, 1e8, 0.45),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
      label: {
        text: `ISS · ${iss.altKm.toFixed(0)} km`,
        font: "10px monospace",
        fillColor: hexToColor("#fbcfe8", 0.95),
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        style: 2,
        verticalOrigin: VerticalOrigin.BOTTOM,
        pixelOffset: new Cartesian2(0, -10),
        scaleByDistance: new NearFarScalar(1e6, 1, 1e8, 0.25),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
      properties: eventPayload({
        lat: iss.lat, lon: iss.lon, location: "Estación Espacial Internacional",
        description:
          `Altitud ${iss.altKm.toFixed(0)} km · ${iss.speedKmh.toFixed(0)} km/h · ` +
          `${iss.visibility === "daylight" ? "a la luz del día" : "en eclipse"}`,
        type: "iss", severity: "low", source: "WhereTheISS.at (TLE NORAD 25544)",
        category: "intel", date_reported: "LIVE", reliability: "Elementos orbitales oficiales",
      }),
    });
    issEntityIdsRef.current.push(id);
  }, [iss, envLayers]);

  // Ionosfera — malla TEC de NOAA. El tamaño y el color del punto son el TEC:
  // azul (bajo) → violeta → magenta (alto), que es donde la señal GNSS llega
  // con retardo y las comunicaciones HF fallan.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    ionoEntityIdsRef.current.forEach((id) => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });
    ionoEntityIdsRef.current = [];

    const active = envLayers ?? new Set<EnvLayerKey>();
    if (!active.has("ionosphere") || !ionosphere || !ionosphere.points.length) return;

    const span = Math.max(1, ionosphere.maxTec - ionosphere.minTec);
    ionosphere.points.forEach((p, i) => {
      const t = Math.min(1, Math.max(0, (p.tec - ionosphere.minTec) / span));
      const id = `iono-${i}`;
      viewer.entities.add({
        id,
        position: Cartesian3.fromDegrees(p.lon, p.lat, 350_000),
        point: {
          pixelSize: 4 + t * 7,
          color: hexToColor(t > 0.66 ? "#f472b6" : t > 0.33 ? "#c084fc" : "#22d3ee", 0.3 + t * 0.45),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: eventPayload({
          lat: p.lat, lon: p.lon, location: "Ionosfera",
          description: `TEC ${p.tec.toFixed(1)} TECU`, type: "ionosphere",
          severity: t > 0.66 ? "high" : "low", source: "NOAA SWPC GLOTEC",
          category: "intel", date_reported: ionosphere.observationTime, reliability: "Medido",
        }),
      });
      ionoEntityIdsRef.current.push(id);
    });
  }, [ionosphere, envLayers]);

  // Cámaras del Alien en su sitio. El marcador lleva `cameraId` en las
  // propiedades para que el clic del visor abra esa cámara en la pestaña UAP.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    cameraEntityIdsRef.current.forEach((id) => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });
    cameraEntityIdsRef.current = [];

    const active = envLayers ?? new Set<EnvLayerKey>();
    if (!active.has("liveCameras")) return;

    // Agrupadas por el escalón de zoom vigente: de lejos, una cámara por
    // celda con la cuenta; de cerca, cada cámara con su nombre.
    const cameraGroups = clusterGeoMarkers(
      cameras.map((camera) => ({ id: camera.id, lat: camera.lat, lon: camera.lon, camera })),
      lodCell,
    );

    cameraGroups.forEach((group) => {
      if (group.kind === "cluster") {
        const names = group.items.slice(0, 6).map((member) => member.camera.label);
        viewer.entities.add(clusterMarkerOptions({
          id: `camera-cluster-${group.id}`,
          lat: group.lat,
          lon: group.lon,
          count: group.items.length,
          color: "#f472b6",
          type: "camera",
          payload: {
            type: "camera",
            source: "Cámaras en directo",
            category: "intel",
            description:
              `${group.items.length} cámaras en esta zona: ${names.join(" · ")}` +
              (group.items.length > names.length ? " …" : "") +
              " · acerca la cámara para abrirlas una a una",
          },
        }));
        cameraEntityIdsRef.current.push(`camera-cluster-${group.id}`);
        return;
      }

      const camera = group.item.camera;
      const id = `camera-${camera.id}`;
      viewer.entities.add({
        id,
        position: Cartesian3.fromDegrees(camera.lon, camera.lat, 0),
        billboard: {
          image: markerIcon("camera", "#f472b6"), width: 22, height: 22,
          scaleByDistance: new NearFarScalar(1e6, 1.4, 1e8, 0.3),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: camera.label,
          font: "9px monospace",
          fillColor: hexToColor("#fbcfe8", 0.9),
          outlineColor: Color.BLACK,
          outlineWidth: 2,
          style: 2,
          verticalOrigin: VerticalOrigin.BOTTOM,
          pixelOffset: new Cartesian2(0, -10),
          // Las etiquetas sólo aparecen de cerca: con 259 cámaras, escribirlas
          // todas a la vez tapaban el globo entero.
          scaleByDistance: new NearFarScalar(1e6, 0.9, 3e7, 0),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: {
          cameraId: camera.id,
          sightingData: JSON.stringify({
            lat: camera.lat, lon: camera.lon, location: camera.label,
            description:
              `${camera.source} · ${camera.categoryLabel}` +
              (camera.approximate ? " · sede aproximada (la ficha da la región)" : "") +
              " · pulsar para ver su ficha",
            type: "camera", severity: "low", source: camera.source,
            category: "intel", date_reported: "LIVE",
          }),
        } as PlainEntityProperties,
      });
      cameraEntityIdsRef.current.push(id);
    });
  }, [cameras, envLayers, lodCell]);

  // Cinturones de Van Allen — los dos toroides de partículas atrapadas por el
  // dipolo. La geometría es la real (sección de cada cinturón en el plano del
  // ecuador magnético, inclinado 9,4° respecto al eje de rotación) y el color
  // del exterior es la intensidad que mide GOES, que orbita *dentro* de él: a
  // 6,6 R⊕ el satélite es parte del cinturón que mide. El interior es de
  // protones y se dibuja gris, sin intensidad, porque ninguna fuente abierta de
  // este proyecto lo mide: pintarlo del color de otro cinturón sería inventarlo.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    vanAllenEntityIdsRef.current.forEach((id) => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });
    vanAllenEntityIdsRef.current = [];

    const active = envLayers ?? new Set<EnvLayerKey>();
    if (!active.has("vanAllen") || !vanAllen || !vanAllen.measuredAt) return;

    const track = (id: string) => vanAllenEntityIdsRef.current.push(id);
    const outerColor = BELT_LEVEL_COLORS[vanAllen.level];
    const toEcef = (x: number, y: number, z: number) =>
      new Cartesian3(x * EARTH_RADIUS_M, y * EARTH_RADIUS_M, z * EARTH_RADIUS_M);

    for (const ring of beltRings("outer")) {
      const id = `van-allen-outer-${ring.radiusEarth}`;
      viewer.entities.add({
        id,
        polyline: {
          positions: ring.points.map((p) => toEcef(p.x, p.y, p.z)),
          width: 2,
          // El anillo exterior, el más lejano, se dibuja más tenue: es el que se
          // pierde antes al alejarse la vista.
          material: hexToColor(outerColor, ring.radiusEarth >= 8 ? 0.4 : 0.65),
          arcType: ArcType.NONE,
        },
        properties: eventPayload({
          location: `Cinturón exterior · ${ring.radiusEarth} R⊕`,
          description:
            `Electrones >2 MeV: ${vanAllen.electronFlux.toFixed(0)} e⁻·cm⁻²·s⁻¹·sr⁻¹ ` +
            `(${vanAllen.level === "quiet" ? "tranquilo" : vanAllen.level === "elevated" ? "elevado" : vanAllen.level === "high" ? "alto" : "extremo"})`,
          type: "vanAllen", severity: vanAllen.level === "high" || vanAllen.level === "extreme" ? "high" : "low",
          source: `NOAA GOES-${vanAllen.satellite} · ${vanAllen.satellites} satélites`, category: "intel",
          date_reported: vanAllen.measuredAt, reliability: "Medido (sección en el plano del ecuador magnético)",
        }),
      });
      track(id);
    }

    for (const ring of beltRings("inner")) {
      const id = `van-allen-inner-${ring.radiusEarth}`;
      viewer.entities.add({
        id,
        polyline: {
          positions: ring.points.map((p) => toEcef(p.x, p.y, p.z)),
          width: 2,
          material: hexToColor("#64748b", 0.45),
          arcType: ArcType.NONE,
        },
        properties: eventPayload({
          location: `Cinturón interior · ${ring.radiusEarth} R⊕`,
          description: "Protones de alta energía. Sin intensidad propia: no hay fuente abierta que lo mida con esta cadencia.",
          type: "vanAllen", severity: "low", source: "Modelo estándar de radiación (geometría)",
          category: "intel", date_reported: "LIVE", reliability: "Geometría, no medida",
        }),
      });
      track(id);
    }

    // Una etiqueta en el borde exterior para poder identificar la capa de un
    // vistazo, como el hueco que dejan las líneas del cinturón.
    const labelRing = beltRings("outer").at(-1);
    const anchor = labelRing?.points[0];
    if (anchor) {
      const id = "van-allen-label";
      viewer.entities.add({
        id,
        position: toEcef(anchor.x, anchor.y, anchor.z),
        billboard: {
          image: markerIcon("belt", outerColor), width: 22, height: 22,
          scaleByDistance: new NearFarScalar(1e7, 1.3, 1e9, 0.4),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: `Van Allen · ${vanAllen.level}`,
          font: "10px monospace",
          fillColor: hexToColor("#fbcfe8", 0.95),
          outlineColor: Color.BLACK, outlineWidth: 2, style: 2,
          verticalOrigin: VerticalOrigin.BOTTOM, pixelOffset: new Cartesian2(0, -10),
          scaleByDistance: new NearFarScalar(1e7, 1, 1e9, 0.3),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        properties: eventPayload({
          location: "Cinturones de Van Allen",
          description:
            `Cinturón exterior medido por GOES: ${vanAllen.electronFlux.toFixed(0)} e⁻·cm⁻²·s⁻¹·sr⁻¹ (${vanAllen.level}). ` +
            "Cinturón interior de protones: sólo geometría, sin intensidad propia.",
          type: "vanAllen", severity: "low", source: "NOAA GOES", category: "intel",
          date_reported: vanAllen.measuredAt, reliability: "Medido",
        }),
      });
      track(id);
    }
  }, [vanAllen, envLayers]);

  // Heliosfera — el viento solar llega por el punto subsolar y sigue de largo
  // por el lado opuesto: la burbuja vista desde dentro, que es lo único que se
  // puede medir de ella (L1, a 1,5 millones de km). La frontera (heliopausa, a
  // ~120 UA, cruzada por las Voyager) va escrita en la ficha porque a escala de
  // globo no es dibujable: sería una esfera 12 000 veces más lejos que el Sol.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    heliosphereEntityIdsRef.current.forEach((id) => {
      const e = viewer.entities.getById(id);
      if (e) viewer.entities.remove(e);
    });
    heliosphereEntityIdsRef.current = [];

    const active = envLayers ?? new Set<EnvLayerKey>();
    if (!active.has("heliosphere") || !solarWind || !solarWind.measuredAt) return;

    const track = (id: string) => heliosphereEntityIdsRef.current.push(id);
    const { lat, lon } = subsolarPoint();
    const fast = solarWind.speedKms >= FAST_WIND_KMS;
    const color = fast ? "#fdba74" : "#fcd34d";
    const south = -lat;

    // Dos trazos radiales: el viento entrando por el punto subsolar y saliendo
    // por el antisolar. Es la dirección real del flujo, no una flecha decorativa.
    viewer.entities.add({
      id: "heliosphere-inflow",
      polyline: {
        positions: [
          Cartesian3.fromDegrees(lon, lat, 1_200_000),
          Cartesian3.fromDegrees(lon, lat, 0),
        ],
        width: 2.5,
        material: hexToColor(color, 0.75),
      },
      properties: eventPayload({
        location: "Viento solar llegando (punto subsolar)",
        description: `Velocidad ${solarWind.speedKms.toFixed(0)} km/s · Bz ${solarWind.bzGsm} nT (${solarWind.bzGsm < 0 ? "acoplado: entra" : "desacoplado: rebota"})`,
        type: "heliosphere", severity: fast ? "moderate" : "low",
        source: "NOAA SWPC · L1 (DSCOVR/ACE)", category: "intel",
        date_reported: solarWind.measuredAt, reliability: "Medido",
      }),
    });
    track("heliosphere-inflow");

    viewer.entities.add({
      id: "heliosphere-outflow",
      polyline: {
        positions: [
          Cartesian3.fromDegrees(lon + 180, south, 0),
          Cartesian3.fromDegrees(lon + 180, south, 1_200_000),
        ],
        width: 2,
        material: hexToColor(color, 0.45),
      },
      properties: eventPayload({
        location: "Viento solar saliendo (lado antisolar)",
        description: "El flujo continúa y estira la magnetosfera en cola: la misma corriente que infla la heliosfera.",
        type: "heliosphere", severity: "low", source: "NOAA SWPC · L1",
        category: "intel", date_reported: solarWind.measuredAt, reliability: "Dirección del flujo (geometría)",
      }),
    });
    track("heliosphere-outflow");

    viewer.entities.add({
      id: "heliosphere-marker",
      position: Cartesian3.fromDegrees(lon, lat, 1_400_000),
      billboard: {
        image: markerIcon("sun", color), width: 24, height: 24,
        scaleByDistance: new NearFarScalar(1e6, 1.3, 1e8, 0.5),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
      label: {
        text: `Viento solar ${solarWind.speedKms.toFixed(0)} km/s`,
        font: "10px monospace",
        fillColor: hexToColor("#fed7aa", 0.95),
        outlineColor: Color.BLACK, outlineWidth: 2, style: 2,
        verticalOrigin: VerticalOrigin.BOTTOM, pixelOffset: new Cartesian2(0, -12),
        scaleByDistance: new NearFarScalar(1e6, 1, 1e8, 0.3),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
      properties: eventPayload({
        location: "Heliosfera · viento solar en L1",
        description:
          `Velocidad ${solarWind.speedKms.toFixed(0)} km/s · campo total ${solarWind.bt} nT · Bz ${solarWind.bzGsm} nT · ` +
          `F10,7 ${solarWind.f107} sfu. Frontera del dominio solar (heliopausa) a ~${HELIOPAUSE_AU} UA: ` +
          "cruzada por Voyager 1 en 2012 (121,6 UA) y Voyager 2 en 2018 (119 UA), sin sondeo en vivo.",
        type: "heliosphere", severity: fast ? "moderate" : "low", source: "NOAA SWPC · viento solar en L1",
        category: "intel", date_reported: solarWind.measuredAt, reliability: "Medido en L1",
      }),
    });
    track("heliosphere-marker");
  }, [solarWind, envLayers]);

  const radarActive = (envLayers ?? new Set<EnvLayerKey>()).has("precipitation");
  const radarClock = radarTime
    ? new Date(radarTime * 1000).toLocaleTimeString("es-ES", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "UTC",
      })
    : null;
  const radarAgeMin = radarTime
    ? Math.max(0, Math.round((Date.now() / 1000 - radarTime) / 60))
    : null;

  return (
    <div ref={containerRef} className="w-full h-full" style={{ background: "#000000" }}>
      {/*
        Reloj y opacidad del radar.

        Van aquí y no en el panel de capas porque sólo tienen sentido con el
        radar delante: la hora dice qué instante se está viendo —un radar sin
        hora es una foto sin fecha— y la opacidad es lo que hace falta para
        comparar la lluvia con el mapa de debajo sin apagar la capa.
      */}
      {radarActive && radarClock ? (
        <div className="pointer-events-auto absolute bottom-16 left-3 z-20 w-52 rounded-lg border border-cyan-400/25 bg-slate-950/85 px-3 py-2 backdrop-blur-xs">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[10px] uppercase tracking-[0.18em] text-cyan-300/70">Radar</span>
            <span className="font-mono text-xs text-cyan-100">{radarClock} UTC</span>
          </div>
          <div className="mt-0.5 text-[10px] text-slate-400">
            {radarAgeMin !== null && radarAgeMin > 0 ? `hace ${radarAgeMin} min` : "último compuesto"}
            {" · 2 h en bucle"}
          </div>
          <label className="mt-2 flex items-center gap-2 text-[10px] text-slate-300">
            <span className="w-14 shrink-0 uppercase tracking-[0.12em] text-cyan-300/60">Opacidad</span>
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.05}
              value={radarOpacity}
              onChange={(event) => setRadarOpacity(Number(event.target.value))}
              className="h-1 w-full cursor-pointer accent-cyan-300"
              aria-label="Opacidad del radar de lluvia"
            />
            <span className="w-8 shrink-0 text-right font-mono text-[10px] text-cyan-200">
              {Math.round(radarOpacity * 100)}%
            </span>
          </label>
        </div>
      ) : null}
    </div>
  );
}

