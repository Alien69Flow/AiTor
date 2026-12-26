import {
	Wind, Cloud, Gauge, Compass, Thermometer, Droplets,
	Sun, Flame, Activity, Plane, Ship, TrendingUp,
	Satellite, AlertTriangle, Shield, Landmark, Radio,
	Bitcoin, Zap, Crosshair, Waves,
	CloudFog, Tornado, SunMedium, MoonStar, Contrast, Camera,
	Leaf, Fish, Snowflake, Factory, CloudDrizzle, Cloudy, Atom,
	ThermometerSun, Sprout, Orbit, RadioTower, Magnet, Video, Radiation,
	Layers,
	type LucideIcon,
} from "lucide-react";

export type EnvLayerKey =
	| "atmosphere"
	| "clouds"
	| "isobars"
	| "wind"
	| "temperature"
	| "humidity"
	| "precipitation"
	| "solarActivity"
	| "wildfires"
	| "earthquakes"
	| "airTraffic"
	| "marineTraffic"
	| "marketData"
	// WorldMonitor-style layers
	| "conflictZones"
	| "nuclearSites"
	| "gammaIrradiators"
	| "militaryBases"
	| "underseaCables"
	| "pipelines"
	| "chokepoints"
	| "satellites"
	| "internetOutages"
	| "economicCenters"
	// Earth-observation layers (NASA GIBS rasters)
	| "satelliteImagery"
	| "airQuality"
	| "dust"
	| "seaTemperature"
	| "uvIndex"
	| "nightLights"
	| "dayNight"
	// Envolturas de la atmósfera y esferas terrestres
	| "cloudTopHeight"
	| "stratosphere"
	| "seaSalinity"
	| "iceSurfaceTemp"
	// Clima, biosfera y sostenibilidad (rasters GIBS sin clave)
	| "precipitationRate"
	| "waterVapor"
	| "ozone"
	| "landSurfaceTemp"
	| "airTemperature"
	| "snowCover"
	| "soilMoisture"
	| "vegetation"
	| "oceanChlorophyll"
	| "oceanCurrents"
	| "seaIce"
	| "carbonDioxide"
	// Herramientas del día a día (Open-Meteo, sin clave)
	| "dryingIndex"
	| "seaState"
	| "snowDepth"
	| "pollen"
	// Atmósfera alta y órbita
	| "ionosphere"
	| "magnetosphere"
	| "vanAllen"
	| "heliosphere"
	| "iss"
	// Cámaras del Alien situadas en el globo
	| "liveCameras"
	// Envolturas de la atmósfera como cascarones, visibles desde fuera
	| "atmosphericShells";

/**
 * Familia de un campo de teselas.
 *
 * Los mapas de calor del mismo planeta no se suman: se tapan. Con temperatura,
 * humedad y precipitación encendidas a la vez el globo se convierte en una
 * mancha translúcida donde no se distingue ninguna de las tres, así que dentro
 * de una familia sólo puede haber una capa dibujada.
 *
 * `clouds` va aparte a propósito: las nubes son contexto translúcido y se
 * entienden encima de cualquier campo, que es como lo hacen los mapas de
 * meteo de verdad.
 */
export type RasterFamily = "weather" | "precipitation" | "clouds" | "surface" | "climate" | "ocean";

export type Tier = "signal" | "node" | "synapse" | "oracle" | "quantum";

export const TIER_RANK: Record<Tier, number> = {
	signal: 0,
	node: 1,
	synapse: 2,
	oracle: 3,
	quantum: 4,
};
export const TIER_LABEL: Record<Tier, string> = {
	signal: "Signal",
	node: "Node",
	synapse: "Synapse",
	oracle: "Oracle",
	quantum: "Quantum",
};

export type LayerGroup =
	| "Atmospheric & Weather"
	| "Biosphere & Climate"
	| "Space & Cosmos"
	| "OSINT & Hazards"
	| "Markets & Feeds"
	| "Strategic Infrastructure"
	| "Geopolitical";

export interface globeLayerDef {
	key: EnvLayerKey;
	label: string;
	group: LayerGroup;
	color: string;
	Icon: LucideIcon;
	/** OpenWeatherMap tile layer id, proxied server-side */
	owm?: (string) | undefined;		/**
		 * NASA GIBS raster tile config (open, no API key). Each layer links its own
		 * TileMatrixSet — asking for the wrong level returns `TILEMATRIXSET is
		 * invalid for LAYER` — and its own TIME availability window, so level and
		 * date policy live here instead of being hard-coded in the renderer.
		 */
		gibs?: ({
			/** GIBS layer identifier (WMTS) */
			layer: string;
			/** GoogleMapsCompatible level linked by that layer (6, 8, 9…) */
			level: number;
			alpha?: number;
			/** Hours to subtract from today for daily products (default 36 ≈ ayer) */
			dateOffsetHours?: number;
			/** Fixed TIME value for layers that no longer publish daily data */
			date?: string;
			/**
			 * Niveles de ampliación que se toleran antes de ocultar la capa. Por
			 * defecto 1, que es el doble de píxel. Los compuestos fijos (mosaicos de
			 * un año concreto) ponen 0: cualquier ampliación ya es data de otra región.
			 */
			maxUpsample?: number;
			/**
			 * Sin segmento TIME. Sirve para dos casos, ambos comprobados contra
			 * el servidor: capas de climatología que no tienen dimensión temporal
			 * (CERES UV, Black Marble) y productos periódicos —compuestos de 16
			 * días, medias mensuales, CO₂— donde pedir una fecha cualquiera
			 * responde 404, pero omitirla devuelve la última disponible. Con
			 * `dateOffsetHours` esas capas fallarían casi todos los días.
			 */
			timeless?: boolean;
		}) | undefinedn casi todos los días.
			 */
			timeless?: (boolean) | undefined;
		};
	/**
	 * Familia del campo de teselas: encender una capa apaga a sus hermanas.
	 * Se asigna en `RASTER_FAMILY_BY_KEY`, no capa por capa, para que el catálogo
	 * no se pueda quedar con dos campos incompatibles encendidos.
	 */
	rasterFamily?: (RasterFamily) | undefined;
	requiredTier: Tier;
	/** Data source attribution */
	source?: (string) | undefined;
	/** How fresh is the data */
	freshness?: (string) | undefined;
	/** Brief description */
	description?: (string) | undefined;
}

/**
 * Fuentes vivas que no son rasters: su capa sólo existe si un conector trae
 * datos reales. Se declaran aquí para que el catálogo y el globo no puedan
 * discrepar sobre qué capas necesitan conector.
 */
/**
 * Envolturas de la atmósfera y esferas de la Tierra, para lo que el panel
 * agrupa pero el globo necesita saber: `key` de la capa que la representa y si
 * existe una fuente abierta capaz de medirla.
 *
 * La mesosfera no tiene capa porque ninguna de las fuentes abiertas que usa
 * este proyecto publica una malla suya: el perfilador MLS de Aura llega a 46 hPa
 * (~22 km, estratosfera alta) y el limbo de OMPS mide aerosoles entre 12 y
 * 20 km. Lo único que el globo dibuja a esa altura es el óvalo auroral (unos
 * 100 km), que es de la termosfera. Se declara aquí para que no parezca un
 * olvido y para que se vea de un vistazo qué falta si aparece una fuente.
 */
export interface EarthShell {
	id: string;
	label: string;
	/** Altura o extensión que abarca. */
	range: string;
	/**
	 * `shell` es una capa de altitud y `sphere` una esfera del sistema (vida,
	 * campo magnético, radiación atrapada, burbuja solar): no se apilan por
	 * altura, pero el panel las presenta juntas porque son la misma pregunta
	 * —qué envuelve a la Tierra y qué lo mide—.
	 */
	kind: "shell" | "sphere";
	/** Capa del globo que la representa, si la hay. */
	layer?: (EnvLayerKey) | undefined;
	/** Instrumento que la mide, cuando existe. */
	source?: (string) | undefined;
	/** Qué queda fuera y por qué, cuando la capa no mide todo lo que abarca. */
	note?: (string) | undefined;
}

export const EARTH_SHELLS: EarthShell[] = [
	// Envolturas por altitud, de la superficie al espacio.
	{
		id: "troposphere", label: "Troposfera", range: "0-16 km", kind: "shell",
		layer: "cloudTopHeight", source: "NASA GIBS · MODIS Cloud Top Height",
	},
	{
		id: "stratosphere", label: "Estratosfera", range: "16-50 km", kind: "shell",
		layer: "stratosphere", source: "NASA GIBS · MERRA-2 a 250 hPa (~10 km)",
		note: "La malla densa más cercana que sirve GIBS es la de 250 hPa (~10 km): el perfilador MLS a 46 hPa barre una franja fina y dejaba el globo casi vacío.",
	},
	{
		id: "mesosphere", label: "Mesosfera", range: "50-85 km", kind: "shell",
		note: "Sin capa: ninguna fuente abierta de este proyecto publica una malla suya (MLS llega a ~22 km y el limbo de OMPS mide aerosoles entre 12 y 20 km).",
	},
	{
		id: "thermosphere", label: "Termosfera / Ionosfera", range: "85-600 km", kind: "shell",
		layer: "ionosphere", source: "NOAA SWPC · GLOTEC (TEC)",
		note: "Lo que se mide es el contenido electrónico total: la ionización, que es la parte útil para radio y GNSS.",
	},
	{
		id: "exosphere", label: "Exosfera", range: "+600 km", kind: "shell",
		layer: "iss", source: "WhereTheISS.at (TLE NORAD 25544)",
		note: "La ISS orbita a ~420 km, dentro de la termosfera alta; la capa marca la frontera con el espacio y la estación que la cruza.",
	},

	// Esferas del sistema: no son alturas, son dominios.
	{
		id: "biosphere", label: "Biosfera", range: "Superficie, agua y aire", kind: "sphere",
		layer: "vegetation", source: "NASA GIBS · MODIS NDVI (16 días)",
		note: "Se lee por el vigor de la vegetación y la clorofila marina: la parte viva del sistema.",
	},
	{
		id: "magnetosphere", label: "Magnetosfera", range: "~10 R⊕ de día, cola a >100 R⊕", kind: "sphere",
		layer: "magnetosphere", source: "NOAA SWPC · OVATION (óvalo auroral)",
		note: "El globo dibuja su huella ionosférica, el óvalo auroral; el campo en L1 lo mide el conector del viento solar (Bt y Bz).",
	},
	{
		id: "vanAllen", label: "Cinturones de Van Allen", range: "1,2-8 R⊕", kind: "sphere",
		layer: "vanAllen", source: "NOAA GOES · electrones >2 MeV",
		note: "La intensidad medida es la del cinturón exterior (GOES está dentro de él, a 6,6 R⊕); el interior es de protones y se dibuja sin intensidad propia.",
	},
	{
		id: "heliosphere", label: "Heliosfera", range: "Frontera a ~120 UA", kind: "sphere",
		layer: "heliosphere", source: "NOAA SWPC · viento solar en L1",
		note: "Se mide lo que la infla (velocidad del viento, Bz y F10,7); la frontera sólo la han cruzado las Voyager, a 121,6 UA (2012) y 119 UA (2018).",
	},
];

export const CONNECTOR_LAYER_KEYS: readonly EnvLayerKey[] = [
	"dryingIndex",
	"seaState",
	"snowDepth",
	"pollen",
	"ionosphere",
	"iss",
	"liveCameras",
	"magnetosphere",
	"satellites",
	"vanAllen",
	"heliosphere",
];

/** Catálogo tal y como lo declara cada capa, antes del techo de plan. */
const LAYER_CATALOG: globeLayerDef[] = [
  // Teselas densas: hielo, vapor, estratosfera y corrientes piden productos
  // de malla completa (VIIRS, MERRA-2, OSCAR) en vez de barridos orbitales.
	// === Atmospheric & Weather ===
	{ 
		key: "atmosphere", 
		label: "Atmosphere", 
		group: "Atmospheric & Weather", 
		color: "#22d3ee", 
		Icon: Wind, 
		requiredTier: "signal",
		description: "Earth's atmospheric halo glow"
	},
	{ 
		key: "clouds", 
		label: "Clouds", 
		group: "Atmospheric & Weather", 
		color: "#7dd3fc", 
		Icon: Cloud, 
		owm: "clouds_new", 
		requiredTier: "signal",
		source: "OpenWeatherMap",
		freshness: "15 min",
		description: "Live cloud coverage from OpenWeatherMap"
	},
	{ 
		key: "temperature", 
		label: "Temperature", 
		group: "Atmospheric & Weather", 
		color: "#fb923c", 
		Icon: Thermometer, 
		owm: "temp_new", 
		requiredTier: "signal",
		source: "OpenWeatherMap",
		freshness: "15 min",
		description: "Global surface temperature map"
	},
	{
		// Radar, no modelo: la tesela de OpenWeatherMap para precipitación es un
		// campo de 8 bits a nivel 10 que al acercarse se ve como píxeles azules
		// cuadrados sobre las nubes. RainViewer compone la red real de radares
		// (suavizada, con nieve), que es lo que hace legible la lluvia de un
		// mapa de meteo. Esta capa no pide teselas propias aquí: la dibuja el
		// conector `useRainViewer` cuando trae el último fotograma.
		key: "precipitation",
		label: "Precipitation (radar)",
		group: "Atmospheric & Weather",
		color: "#60a5fa",
		Icon: Droplets,
		requiredTier: "signal",
		source: "RainViewer · red global de radares",
		freshness: "10 min",
		description: "Lluvia y nieve observadas por radar, no un modelo: se ve la forma real de las células de precipitación"
	},
	{
		key: "atmosphericShells",
		label: "Envolturas atmosféricas",
		group: "Atmospheric & Weather",
		color: "#7dd3fc",
		Icon: Layers,
		requiredTier: "signal",
		source: "Modelo estándar US 1976 (techos de cada capa)",
		freshness: "Estático",
		description: "Troposfera, estratosfera, mesosfera y termosfera como cascarones, visibles al mirar el planeta desde fuera"
	},
	{
		key: "humidity",
		label: "Humidity %",
		group: "Atmospheric & Weather",
		color: "#22d3ee",
		Icon: Droplets,
		requiredTier: "signal",
		source: "NASA GIBS · AIRS HR superficial (Open-Meteo para los puntos)",
		freshness: "1 día · 15 min en los puntos",
		description: "Humedad relativa global: malla AIRS sobre el globo y lectura puntual de Open-Meteo al abrir el marcador",
		gibs: { layer: "AIRS_L2_Surface_Relative_Humidity_Day", level: 6, alpha: 0.7, dateOffsetHours: 36 },
	},
	{ 
		key: "isobars", 
		label: "Isobars / Pressure", 
		group: "Atmospheric & Weather", 
		color: "#a5b4fc", 
		Icon: Gauge, 
		owm: "pressure_new", 
		requiredTier: "node",
		source: "OpenWeatherMap",
		freshness: "15 min",
		description: "Barometric pressure lines and gradients"
	},	{
		key: "wind",
		label: "Wind Speed & Dir.",
		group: "Atmospheric & Weather",
		color: "#6ee7b7",
		Icon: Compass,
		owm: "wind_new",
		requiredTier: "node",
		source: "OpenWeatherMap",
		freshness: "15 min",
		description: "Global wind patterns and direction"
	},
	{
		key: "satelliteImagery",
		label: "Satellite (True Color)",
		group: "Atmospheric & Weather",
		color: "#e2e8f0",
		Icon: Camera,
		requiredTier: "signal",
		source: "NASA GIBS · MODIS Terra",
		freshness: "1 día",
		description: "Composición real color del pase MODIS de hoy",
		gibs: { layer: "MODIS_Terra_CorrectedReflectance_TrueColor", level: 9, alpha: 1, dateOffsetHours: 36 },
	},
	{
		key: "airQuality",
		label: "Air Quality (AOD)",
		group: "Atmospheric & Weather",
		color: "#a3e635",
		Icon: CloudFog,
		requiredTier: "signal",
		source: "NASA GIBS · MODIS AOD 3km",
		freshness: "1 día",
		description: "Espesor óptico de aerosoles — contaminación y smog global",
		gibs: { layer: "MODIS_Terra_Aerosol_Optical_Depth_3km", level: 6, alpha: 0.7 },
	},
	{
		key: "dust",
		label: "Dust / Polvo",
		group: "Atmospheric & Weather",
		color: "#d6d3d1",
		Icon: Tornado,
		requiredTier: "signal",
		source: "NASA GIBS · MERRA-2 (reanálisis)",
		freshness: "Media mensual",
		description: "Masa de polvo en superficie (Sahara, tormentas de arena) según el reanálisis MERRA-2",
		// El producto diario de AIRS es un barrido L2: sobre el Sahara devolvía
		// teselas con un 0,2 % de píxeles y parecía que la capa no existía.
		// MERRA-2 es una malla completa (100 % de píxeles) y, eso sí, media
		// mensual: el panel lo dice en «frescura».
		gibs: { layer: "MERRA2_Dust_Surface_Mass_Concentration_Monthly", level: 6, alpha: 0.7, timeless: true },
	},
	{
		key: "seaTemperature",
		label: "Sea Temperature (SST)",
		group: "Atmospheric & Weather",
		color: "#38bdf8",
		Icon: Waves,
		requiredTier: "signal",
		source: "NASA GIBS · GHRSST MUR25",
		freshness: "1-2 días",
		description: "Temperatura superficial del océano (1/25°)",
		gibs: { layer: "GHRSST_L4_MUR25_Sea_Surface_Temperature", level: 6, alpha: 0.8, dateOffsetHours: 60 },
	},
	{
		key: "uvIndex",
		label: "UV Index",
		group: "Atmospheric & Weather",
		color: "#e879f9",
		Icon: SunMedium,
		requiredTier: "signal",
		source: "NASA GIBS · CERES (climatología)",
		freshness: "Clima",
		description: "Índice ultravioleta medio — patrón global estacional",
		gibs: { layer: "CERES_Combined_Surface_UV_Index_All_Sky_Monthly", level: 6, alpha: 0.75, timeless: true },
	},
	{
		key: "dayNight",
		label: "Day / Night",
		group: "Atmospheric & Weather",
		color: "#facc15",
		Icon: Contrast,
		requiredTier: "signal",
		source: "Cesium (sol)",
		freshness: "En vivo",
		description: "Terminador día/noche — sombras reales según el sol"
	},
	{
		key: "precipitationRate",
		label: "Precipitation (GPM)",
		group: "Atmospheric & Weather",
		color: "#38bdf8",
		Icon: CloudDrizzle,
		requiredTier: "signal",
		source: "NASA GIBS · GPM IMERG",
		freshness: "~1 día (última pasada)",
		description: "Tasa de lluvia medida por satélite, no por radar",
		gibs: { layer: "IMERG_Precipitation_Rate", level: 6, alpha: 0.75, timeless: true },
	},
	{
		key: "waterVapor",
		label: "Vapor de agua",
		group: "Atmospheric & Weather",
		color: "#67e8f9",
		Icon: Cloudy,
		requiredTier: "signal",
		source: "NASA GIBS · MERRA-2 (reanálisis)",
		freshness: "Mensual (última disponible)",
		description: "Columna de vapor de agua precipitable en toda la malla, océano y continente: media mensual del reanálisis",
		gibs: { layer: "MERRA2_Total_Precipitable_Water_Vapor_Monthly", level: 6, alpha: 0.7, timeless: true },
	},
	{
		key: "ozone",
		label: "Ozono",
		group: "Atmospheric & Weather",
		color: "#a78bfa",
		Icon: Atom,
		requiredTier: "signal",
		source: "NASA GIBS · OMPS",
		freshness: "1 día",
		description: "Columna total de ozono — agujero antártico y distribución global",
		gibs: { layer: "OMPS_Ozone_Total_Column", level: 6, alpha: 0.7, timeless: true },
	},
	{
		key: "cloudTopHeight",
		label: "Troposfera · techo de nubes",
		group: "Atmospheric & Weather",
		color: "#93c5fd",
		Icon: Cloud,
		requiredTier: "signal",
		source: "NASA GIBS · AIRS Cloud Top Height",
		freshness: "1 día",
		description: "A qué altura está el techo de cada nube: el grosor real de la troposfera, de 2 km en los polos a 16 km en el ecuador",
		// El equivalente de MODIS responde 500 en GIBS desde que se retiró su
		// serie (última imagen 2022); AIRS publica la misma magnitud cada día.
		gibs: { layer: "AIRS_L2_Cloud_Top_Height_Day", level: 6, alpha: 0.8, dateOffsetHours: 36 },
	},
	{
		key: "stratosphere",
		label: "Temperatura a 250 hPa",
		group: "Atmospheric & Weather",
		color: "#818cf8",
		Icon: Gauge,
		requiredTier: "signal",
		source: "NASA GIBS · MERRA-2 (250 hPa)",
		freshness: "Media mensual",
		description: "Temperatura a 250 hPa (~10,5 km), media mensual del reanálisis: cubre el globo entero en vez de un barrido de limbo",
		gibs: { layer: "MERRA2_Air_Temperature_250hPa_Monthly", level: 6, alpha: 0.75, timeless: true },
	},
	{
		key: "landSurfaceTemp",
		label: "Temp. superficie terrestre",
		group: "Atmospheric & Weather",
		color: "#fb7185",
		Icon: ThermometerSun,
		requiredTier: "signal",
		source: "NASA GIBS · MODIS LST",
		freshness: "1 día",
		description: "Temperatura del suelo y de la cubierta vegetal, de día",
		gibs: { layer: "MODIS_Terra_Land_Surface_Temp_Day", level: 7, alpha: 0.75, dateOffsetHours: 36 },
	},
	{
		key: "airTemperature",
		label: "Temperatura del aire",
		group: "Atmospheric & Weather",
		color: "#f97316",
		Icon: ThermometerSun,
		requiredTier: "signal",
		source: "NASA GIBS · AIRS (satélite)",
		freshness: "1 día",
		description: "Temperatura del aire a 2 m medida por AIRS: no depende del modelo de OpenWeather",
		gibs: { layer: "AIRS_L2_Surface_Air_Temperature_Day", level: 6, alpha: 0.75, dateOffsetHours: 36 },
	},
	{
		key: "snowCover",
		label: "Nieve (NDSI)",
		group: "Atmospheric & Weather",
		color: "#e0f2fe",
		Icon: Snowflake,
		requiredTier: "signal",
		source: "NASA GIBS · MODIS NDSI",
		freshness: "1 día",
		description: "Cobertura de nieve por índice NDSI: dónde hay manto y dónde se ha fundido",
		// El compuesto diario va uno o dos días por detrás: pedir la fecha de hoy
		// devuelve 404. Sin segmento TIME GIBS no falla, pero sirve un mosaico
		// vacío (921 B frente a los 6 409 B de una pasada real), así que se pide
		// la fecha de hace 48 h en vez de dejarlo «sin fecha».
		gibs: { layer: "MODIS_Terra_NDSI_Snow_Cover", level: 8, alpha: 0.85, dateOffsetHours: 48 },
	},

	// === Biosphere & Climate ================================================
	{
		key: "vegetation",
		label: "Vegetación (NDVI)",
		group: "Biosphere & Climate",
		color: "#4ade80",
		Icon: Leaf,
		requiredTier: "signal",
		source: "NASA GIBS · MODIS NDVI",
		freshness: "Compuesto de 16 días",
		description: "Vigor de la vegetación: selva, cultivos, sequía y reverdecimiento",
		gibs: { layer: "MODIS_Terra_L3_NDVI_16Day", level: 9, alpha: 0.85, timeless: true },
	},
	{
		key: "oceanChlorophyll",
		label: "Clorofila marina",
		group: "Biosphere & Climate",
		color: "#34d399",
		Icon: Fish,
		requiredTier: "signal",
		source: "NASA GIBS · VIIRS",
		freshness: "~4 días de retraso",
		description: "Fitoplancton: la base de la cadena trófica y el bombeo de carbono",
		// El producto publica con ~4 días de retraso (TIME por defecto = último día
		// disponible). Con `dateOffsetHours: 36` la URL pedía una fecha que aún no
		// existe y GIBS respondía 404: la capa estaba en la leyenda y no pintaba
		// nada. Sin segmento TIME, GIBS sirve ese último día.
		gibs: { layer: "VIIRS_SNPP_L2_Chlorophyll_A", level: 7, alpha: 0.8, timeless: true },
	},
	{
		key: "oceanCurrents",
		label: "Corrientes oceánicas",
		group: "Biosphere & Climate",
		color: "#2dd4bf",
		Icon: Waves,
		requiredTier: "signal",
		// OSCAR es el único vector de corrientes que GIBS sirve como tesela, y su
		// producto es un compuesto de 5 días: pedirle un día suelto devuelve 404.
		// sin segmento TIME GIBS sirve el último compuesto, así que la capa sigue
		// a la última pasada en vez de quedarse congelada en 2024.
		source: "NASA GIBS · OSCAR (compuesto de 5 días)",
		freshness: "Último compuesto disponible",
		description: "Corriente superficial este-oeste (componente zonal): compuesto de 5 días de la última pasada de OSCAR",
		gibs: {
			layer: "OSCAR_Sea_Surface_Currents_Zonal",
			level: 6,
			alpha: 0.8,
			timeless: true,
			maxUpsample: 0,
		},
	},
	{
		key: "soilMoisture",
		label: "Humedad del suelo",
		group: "Biosphere & Climate",
		color: "#a3e635",
		Icon: Sprout,
		requiredTier: "signal",
		source: "NASA GIBS · SMAP L4",
		freshness: "1-3 días",
		description: "Agua en la zona radicular — sequía agrícola antes de que se vea",
		gibs: { layer: "SMAP_L4_Analyzed_Root_Zone_Soil_Moisture", level: 6, alpha: 0.75, timeless: true },
	},
	{
		key: "carbonDioxide",
		label: "CO₂ (OCO-2)",
		group: "Biosphere & Climate",
		color: "#f97316",
		Icon: Factory,
		requiredTier: "signal",
		source: "NASA GIBS · OCO-2 (muestreo orbital)",
		freshness: "Media mensual",
		description: "Columna media de CO₂ del último día con pasada de OCO-2: es un barrido orbital, así que deja franjas sin dato entre órbitas",
		gibs: { layer: "OCO-2_Carbon_Dioxide_Total_Column_Average", level: 8, alpha: 0.8, timeless: true },
	},
	{
		key: "seaIce",
		label: "Hielo marino",
		group: "Biosphere & Climate",
		color: "#e0f2fe",
		Icon: Snowflake,
		requiredTier: "signal",
		source: "NASA GIBS · AMSR2/GCOM-W1, 25 km",
		freshness: "Última pasada publicada",
		description: "Concentración de hielo marino de polo a polo, medida cada día a 25 km",
		// AMSR2 mide la concentración en una rejilla polar de 25 km. GIBS
		// ya no la actualiza a diario: sin segmento TIME sirve la última pasada.
		gibs: { layer: "AMSRU2_Sea_Ice_Concentration_25km", level: 6, alpha: 0.85, timeless: true },
	},
	{
		key: "iceSurfaceTemp",
		label: "Temperatura del hielo",
		group: "Biosphere & Climate",
		color: "#a5f3fc",
		Icon: Thermometer,
		requiredTier: "signal",
		source: "NASA GIBS · MODIS Ice Surface Temp",
		freshness: "1 día",
		description: "Criósfera: a qué temperatura está el hielo y la nieve, el termómetro del deshielo",
		gibs: { layer: "MODIS_Terra_Ice_Surface_Temp_Day", level: 7, alpha: 0.8, dateOffsetHours: 36 },
	},
	{
		key: "seaSalinity",
		label: "Salinidad del mar",
		group: "Biosphere & Climate",
		color: "#2dd4bf",
		Icon: Waves,
		requiredTier: "signal",
		source: "NASA GIBS · SMAP (8 días)",
		freshness: "8 días",
		description: "Hidrosfera: salinidad superficial, que marca corrientes, lluvia y deshielo",
		gibs: { layer: "SMAP_L3_Sea_Surface_Salinity_CAP_8Day_RunningMean", level: 6, alpha: 0.75, timeless: true },
	},

	// === Space & Cosmos ===
	{
		key: "iss",
		label: "ISS en vivo",
		group: "Space & Cosmos",
		color: "#f87171",
		Icon: Orbit,
		requiredTier: "signal",
		source: "WhereTheISS.at (TLE oficial)",
		freshness: "10 s",
		description: "Posición real de la Estación Espacial: latitud, longitud y altitud",
	},
	{
		key: "ionosphere",
		label: "Termosfera · Ionosfera (TEC)",
		group: "Space & Cosmos",
		color: "#22d3ee",
		Icon: RadioTower,
		// La ionosfera se mide con un TEC público de NOAA: no cuesta nada servirla
		// y es parte de la misma pregunta que la estratosfera y la exosfera, así
		// que basta con tener cuenta. Antes pedía Synapse y quedaba en gris sin
		// explicación aparente al lado de sus vecinas.
		requiredTier: "node",
		source: "NOAA SWPC · GLOTEC",
		freshness: "10 min",
		description: "Contenido electrónico total de la termosfera: retraso de señal GNSS y corte de radio HF",
	},
	{
		key: "magnetosphere",
		label: "Magnetosfera (óvalo)",
		group: "Space & Cosmos",
		color: "#c084fc",
		Icon: Magnet,
		// Mismo criterio que la ionosfera: el óvalo auroral sale de OVATION, que
		// es abierto, y su sitio es la lista de envolturas de la Tierra.
		requiredTier: "node",
		source: "NOAA SWPC · OVATION",
		freshness: "30 min",
		description: "Huella ionosférica de la magnetosfera: el óvalo auroral, sin depender del Kp",
	},
	{
		key: "vanAllen",
		label: "Cinturones de Van Allen",
		group: "Space & Cosmos",
		color: "#f0abfc",
		Icon: Radiation,
		// Los cinturones cierran la lista de esferas; dejarlos tras Synapse partía
		// la secuencia en dos y hacía que la mitad pareciera no existir.
		requiredTier: "node",
		source: "NOAA GOES · electrones >2 MeV",
		freshness: "5 min",
		description: "Los dos toroides de partículas atrapadas (1,2-8 R⊕) en el plano del ecuador magnético, con la intensidad que mide GOES",
	},
	{
		key: "heliosphere",
		label: "Heliosfera · viento solar",
		group: "Space & Cosmos",
		color: "#fdba74",
		Icon: Sun,
		requiredTier: "signal",
		source: "NOAA SWPC · viento solar en L1",
		freshness: "1-5 min",
		description: "Velocidad del viento solar, Bz y F10,7 medidos en L1: lo que infla la burbuja que envuelve el Sistema Solar",
	},
	{
		key: "solarActivity",
		label: "Solar Activity",
		group: "Space & Cosmos",
		color: "#c084fc",
		Icon: Sun,
		requiredTier: "node",
		source: "NOAA SWPC",
		freshness: "30 min",
		// Sin ráster: esta capa dibuja la corona de aurora y el Kp. Tenía colgada
		// una capa GIBS de luces nocturnas que no tiene relación con el Sol y que
		// además duplicaba «Night Lights», así que encenderla oscurecía el globo
		// en vez de mostrar la actividad solar.
		description: "Kp index and aurora borealis intensity",
	},
	{
		key: "nightLights",
		label: "Night Lights",
		group: "Space & Cosmos",
		color: "#fde68a",
		Icon: MoonStar,
		requiredTier: "signal",
		source: "NASA GIBS · VIIRS Black Marble",
		freshness: "Mosaico 2016",
		description: "Luces nocturnas vistas desde el espacio",
		// Mosaico cerrado de 2016 a z8: ampliado siquiera un nivel, las manchas
		// de luz que caen sobre tu ciudad son de la tesela de 600 km de al lado.
		gibs: { layer: "VIIRS_Black_Marble", level: 8, alpha: 0.9, date: "2016-01-01", maxUpsample: 0 },
	},

	// === OSINT & Hazards ===
	{
		key: "liveCameras",
		label: "Cámaras del Alien",
		group: "OSINT & Hazards",
		color: "#f472b6",
		Icon: Video,
		requiredTier: "signal",
		source: "Monitor UAP (cámaras curadas)",
		freshness: "En vivo",
		description: "Las cámaras de la pestaña Alien en su sitio real; al pulsar se abre su directo",
	},
	{
		key: "wildfires",
		label: "Wildfires (FIRMS)",
		group: "OSINT & Hazards",
		color: "#fb923c",
		Icon: Flame,
		requiredTier: "signal",
		source: "NASA FIRMS",
		freshness: "3 hours",
		description: "Detecciones activas de fuego (puntos FIRMS NRT)"
	},
	{ 
		key: "earthquakes", 
		label: "Earthquakes (USGS)", 
		group: "OSINT & Hazards", 
		color: "#fbbf24", 
		Icon: Activity, 
		requiredTier: "signal",
		source: "USGS",
		freshness: "5 min",
		description: "Real-time earthquake data from USGS"
	},
	{ 
		key: "airTraffic", 
		label: "Air Traffic", 
		group: "OSINT & Hazards", 
		color: "#e2e8f0", 
		Icon: Plane, 
		requiredTier: "signal",
		source: "OpenSky Network",
		freshness: "2 min",
		description: "Live flight tracking via OpenSky"
	},
	{ 
		key: "marineTraffic", 
		label: "Marine Traffic", 
		group: "OSINT & Hazards", 
		color: "#38bdf8", 
		Icon: Ship, 
		// Signal: el AIS abierto ya lo sirve `/api/traffic?kind=marine` sin coste
		// por petición. Pedir cuenta para ver barcos dejaba la capa bloqueada en
		// el panel mientras el globo de al lado ya la tenía descargada.
		requiredTier: "signal",
		source: "VesselFinder / AIS",
		freshness: "3 min",
		description: "Ship tracking via VesselFinder AIS"
	},

	// === Markets & Feeds ===
	{ 
		key: "marketData", 
		label: "Live Market Data", 
		group: "Markets & Feeds", 
		color: "#fbbf24", 
		Icon: TrendingUp, 
		requiredTier: "signal",
		source: "CoinGecko",
		freshness: "1 min",
		description: "Cryptocurrency and market data"
	},

	// === Strategic Infrastructure (WorldMonitor Integration) ===
	{ 
		key: "conflictZones", 
		label: "Conflict Zones", 
		group: "Geopolitical", 
		color: "#dc2626", 
		Icon: Crosshair, 
		// GDELT y UCDP son abiertos: sin coste que proteger.
		requiredTier: "signal",
		source: "UCDP / WorldMonitor",
		freshness: "Daily",
		description: "Active armed conflict zones and events"
	},
	{ 
		key: "nuclearSites", 
		label: "Nuclear Sites", 
		group: "Strategic Infrastructure", 
		color: "#7c3aed", 
		Icon: AlertTriangle, 
		requiredTier: "node",
		source: "WorldMonitor Registry",
		freshness: "Static",
		description: "Nuclear facilities and power plants"
	},
	// Plantas de irradiación gamma (esterilización y tratamiento de alimentos).
	// Catálogo reconstruido desde el volcado de la IAEA DIIF: cada punto está
	// validado por geolocalización inversa contra OpenStreetMap, así que la
	// ciudad y el país de la ficha son los del lugar, no los de una lista
	// paralela que no se podía unir por fila.
	{ 
		key: "gammaIrradiators", 
		label: "Gamma Irradiators", 
		group: "Strategic Infrastructure", 
		color: "#f59e0b", 
		Icon: Radiation, 
		requiredTier: "node",
		source: "IAEA DIIF",
		freshness: "Static",
		description: "Industrial gamma irradiation plants: medical sterilisation and food treatment"
	},
	{ 
		key: "militaryBases", 
		label: "Military Bases", 
		group: "Strategic Infrastructure", 
		color: "#4b5563", 
		Icon: Shield, 
		requiredTier: "node",
		source: "WorldMonitor Registry",
		freshness: "Static",
		description: "Major military installations worldwide"
	},
	{ 
		key: "underseaCables", 
		label: "Undersea Cables", 
		group: "Strategic Infrastructure", 
		color: "#0891b2", 
		Icon: Waves, 
		requiredTier: "node",
		source: "WorldMonitor Registry",
		freshness: "Static",
		description: "Submarine communications cables"
	},
	{ 
		key: "pipelines", 
		label: "Pipelines", 
		group: "Strategic Infrastructure", 
		color: "#ca8a04", 
		Icon: Landmark, 
		requiredTier: "node",
		source: "WorldMonitor Registry",
		freshness: "Static",
		description: "Major oil and gas pipelines"
	},
	{ 
		key: "chokepoints", 
		label: "Strategic Chokepoints", 
		group: "Strategic Infrastructure", 
		color: "#ea580c", 
		Icon: Zap, 
		requiredTier: "node",
		source: "WorldMonitor Registry",
		freshness: "Static",
		description: "Critical maritime straits and canals"
	},
	{ 
		key: "satellites", 
		label: "Orbital Surveillance", 
		group: "Space & Cosmos", 
		color: "#8b5cf6", 
		Icon: Satellite, 
		requiredTier: "node",
		source: "Space-Track.org",
		freshness: "1 hour",
		description: "Active satellite positions"
	},
	{ 
		key: "internetOutages", 
		label: "Internet Outages", 
		group: "OSINT & Hazards", 
		color: "#dc2626", 
		Icon: Radio, 
		requiredTier: "node",
		source: "WorldMonitor / Oracle",
		freshness: "15 min",
		description: "Real-time internet disruption events"
	},	{
		key: "economicCenters", 
		label: "Economic Centers", 
		group: "Markets & Feeds", 
		color: "#10b981", 
		Icon: TrendingUp, 
		requiredTier: "signal",
		source: "WorldMonitor Registry",
		freshness: "Static",
		description: "Major financial and economic hubs"
	},

	// === El día a día (Open-Meteo, sin clave) ===
	// Cuatro preguntas cotidianas que el globo no sabía contestar: si tiendes la
	// ropa, si te bañas, si hay nieve en la estación y cuánto polen hay. Las tres
	// APIs de Open-Meteo son abiertas y se piden en una sola rejilla batida, así
	// que ninguna de estas capas necesita clave ni proxy.
	{
		key: "dryingIndex",
		label: "Secado de la ropa",
		group: "Atmospheric & Weather",
		color: "#facc15",
		Icon: ThermometerSun,
		requiredTier: "signal",
		source: "Open-Meteo · previsión horaria",
		freshness: "15 min",
		description: "Índice de secado 0-100 con temperatura, humedad, viento y lluvia",
	},
	{
		key: "seaState",
		label: "Estado del mar",
		group: "Atmospheric & Weather",
		color: "#0ea5e9",
		Icon: Waves,
		requiredTier: "signal",
		source: "Open-Meteo Marine · oleaje y mar de fondo",
		freshness: "15 min",
		description: "Altura de ola, mar de fondo y bandera de baño en la costa",
	},
	{
		key: "snowDepth",
		label: "Nieve y cota",
		group: "Atmospheric & Weather",
		color: "#e2e8f0",
		Icon: Snowflake,
		requiredTier: "signal",
		source: "Open-Meteo · espesor, nevada e isoterma de 0 °C",
		freshness: "15 min",
		description: "Nieve en estaciones de esquí y cota de nieve",
	},
	{
		key: "pollen",
		label: "Polen y alergias",
		group: "Biosphere & Climate",
		color: "#c084fc",
		Icon: Sprout,
		requiredTier: "signal",
		source: "CAMS Europe vía Open-Meteo Air Quality",
		freshness: "1 h",
		description: "Gramíneas, olivo, abedul, aliso y ambrosía (sólo Europa)",
	},
];

/**
 * Techo de plan del mapa: con cuenta registrada se enciende **todo**.
 *
 * El globo no vende capas. Todas sus fuentes son abiertas o las paga ya el
 * proyecto (NASA GIBS, Open-Meteo, OpenWeather por su función, CelesTrak,
 * GDACS, el registro estático de infraestructura), así que esconder una detrás
 * de un plan de pago no protegía ningún coste: dejaba el panel con capas en
 * gris que no se podían probar. Lo que se vende son los agentes, las skills y
 * los cupos, y eso se cobra en el endpoint, no aquí.
 *
 * Se aplica al construir el catálogo y no a mano capa por capa para que una
 * capa nueva no pueda volver a colarse detrás de un plan sin que salte la
 * prueba que lo comprueba (`globe-layers.test.ts`).
 */
export const LAYER_TIER_CAP: Tier = "node";

/**
 * Qué campo contradice a qué campo.
 *
 * Va en una tabla y no en cada entrada del catálogo para que sea imposible
 * añadir un ráster nuevo sin familia (la prueba del catálogo lo exige) y para
 * ver de un vistazo que no hay dos campos apilables en el mismo saco.
 */
const RASTER_FAMILY_BY_KEY: Partial<Record<EnvLayerKey, RasterFamily>> = {
	// Campos atmosféricos: se sustituyen entre sí.
	temperature: "weather",
	humidity: "weather",
	isobars: "weather",
	wind: "weather",
	airQuality: "weather",
	dust: "weather",
	uvIndex: "weather",
	waterVapor: "weather",
	ozone: "weather",
	cloudTopHeight: "weather",
	stratosphere: "weather",
	airTemperature: "weather",
	// Precipitación: radar observado o la malla diaria de IMERG, no las dos.
	precipitationRate: "precipitation",
	// Nubes: contexto translúcido, compatible con cualquier campo.
	clouds: "clouds",
	// Imagen del suelo.
	satelliteImagery: "surface",
	nightLights: "surface",
	// Biosfera y clima.
	landSurfaceTemp: "climate",
	snowCover: "climate",
	vegetation: "climate",
	soilMoisture: "climate",
	carbonDioxide: "climate",
	seaIce: "climate",
	// Océano.
	seaTemperature: "ocean",
	oceanChlorophyll: "ocean",
	oceanCurrents: "ocean",
	seaSalinity: "ocean",
	iceSurfaceTemp: "ocean",
};

export const GLOBE_LAYERS: globeLayerDef[] = LAYER_CATALOG.map((layer) => ({
	...layer,
	requiredTier:
		TIER_RANK[layer.requiredTier] > TIER_RANK[LAYER_TIER_CAP] ? LAYER_TIER_CAP : layer.requiredTier,
	rasterFamily: layer.rasterFamily ?? RASTER_FAMILY_BY_KEY[layer.key],
}));

export const LAYER_GROUPS: LayerGroup[] = [
	"Atmospheric & Weather",
	"Biosphere & Climate",
	"Space & Cosmos",
	"OSINT & Hazards",
	"Markets & Feeds",
	"Strategic Infrastructure",
	"Geopolitical",
];

/**
 * Lo que se ve al abrir el globo.
 *
 * Regla: un solo campo de teselas de la misma familia. Antes venían encendidas
 * temperatura, humedad y precipitación a la vez y el planeta era una mancha
 * translúcida; ahora la lectura la llevan las nubes (contexto suave), el radar
 * de lluvia y los puntos de datos, y el resto de campos está a un clic.
 */
export const DEFAULT_ACTIVE_LAYERS: EnvLayerKey[] = [
	// La atmósfera que se ve al abrir es la de Cesium (cielo y halo reales, con
	// dispersión del Sol) más sus envolturas dibujadas: troposfera, estratosfera
	// y termosfera como cascarones translúcidos. Con sólo el halo, la escalera
	// atmosférica no se podía ver desde fuera y el catálogo la anunciaba.
	"atmosphere",
	"atmosphericShells",
	// Meteo de entrada: nubes como contexto translúcido, tasa de lluvia del
	// satélite (GPM IMERG) y temperatura del aire. El radar de RainViewer queda
	// a un clic: encender IMERG y radar a la vez apila dos campos azules sobre
	// el mismo píxel.
	"clouds",
	"precipitationRate",
	"temperature",
	"wildfires",
	"earthquakes",
	"airTraffic",
	// Tráfico marítimo y conflictos: existían en el catálogo y había que
	// descubrirlos en el panel para que el planeta contara lo que pasa.
	"marineTraffic",
	"conflictZones",
	"marketData",
	"iss",
	"liveCameras",
	// Las dos esferas que el panel destaca, encendidas para que se vea de
	// entrada qué mide el globo más allá de la superficie.
	"vanAllen",
	"heliosphere",
];

/**
 * Capas de la misma familia que una dada: encender una apaga a sus hermanas.
 * No incluye la propia capa ni las que no comparten campo.
 */
export function rasterSiblings(key: EnvLayerKey): EnvLayerKey[] {
	const family = GLOBE_LAYERS.find((layer) => layer.key === key)?.rasterFamily;
	if (!family) return [];
	return GLOBE_LAYERS.filter(
		(layer) => layer.key !== key && layer.rasterFamily === family,
	).map((layer) => layer.key);
}

export function layerDef(key: EnvLayerKey): globeLayerDef | undefined {
	return GLOBE_LAYERS.find((l) => l.key === key);
}

/**
 * ¿La pinta Cesium como teselas? Cada capa así es una `ImageryLayer` con su
 * propia caché de texturas en la GPU; las de puntos, las esferas y los
 * servicios que no son ráster no cuestan lo mismo.
 */
export function isRasterLayer(def: globeLayerDef): boolean {
	return Boolean(def.gibs || def.owm);
}

/**
 * Techo de capas de teselas dibujadas a la vez.
 *
 * Encender las veinte a la vez agota la memoria de texturas y el navegador
 * pierde el contexto WebGL: el globo se queda negro o con bandas de colores
 * (reproducido en local con 37 capas, `THREE.WebGLRenderer: Context Lost`).
 * No es un límite de estilo: es lo mismo que hacen Windy o earth.nullschool,
 * donde se comparan dos o tres capas, no veinte. Ocho deja sitio para comparar
 * atmósfera (nubes + temperatura + lluvia + viento) con océano y biosfera sin
 * tocar el techo; con seis, encender «Todas» apagaba justo las que el usuario
 * acababa de pedir.
 */
export const MAX_RASTER_LAYERS = 8;
