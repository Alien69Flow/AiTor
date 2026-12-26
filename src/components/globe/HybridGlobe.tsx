import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { lazyWithRetry } from "@/lib/lazy-retry";
import { useIsMobile } from "@/hooks/use-mobile";
import { type UnifiedHotspotData } from "./GlobeScene";
import type { EnvLayerKey } from "@/lib/globe-layers";
import type { ViewScale } from "./GlobeScaleHud";
import type { Earthquake } from "@/hooks/useEarthquakes";
import type { SurfaceWeatherPoint } from "@/hooks/connectors/useSurfaceWeather";
import type { SubmarineCable } from "@/hooks/connectors/useSubmarineCables";
import type { BitcoinNode } from "@/hooks/connectors/useBitcoinNodes";
import type { GdeltEvent } from "@/hooks/connectors/useGdeltEvents";
import type { ConflictEvent } from "@/lib/conflict-events";
import type { FireDetection } from "@/hooks/connectors/useFirmsFires";
import type { NasaEvent } from "@/hooks/useNasaEvents";
import type { UAPSighting } from "@/hooks/useUAPSightings";
import type { Flight } from "@/hooks/useAirTraffic";
import type { Ship } from "@/hooks/useMarineTraffic";
import { useSatellites } from "@/hooks/useSatellites";
import { useInternetOutages } from "@/hooks/useInternetOutages";
import type { IssPosition } from "@/hooks/connectors/useIssPosition";
import type { IonosphereMesh } from "@/hooks/connectors/useIonosphere";
import type { PlacedCamera } from "@/lib/live-camera-places";
import type { VanAllenBelts } from "@/hooks/connectors/useVanAllenBelts";
import type { SolarWind } from "@/hooks/connectors/useSolarWind";
import type { EnvironmentGrid } from "@/hooks/connectors/useEnvironmentGrid";

const CesiumGlobe = lazyWithRetry(() =>
  import("./CesiumGlobe").then((m) => ({ default: m.CesiumGlobe }))
);

export interface HybridGlobeProps {
  layers: Set<EnvLayerKey>;
  onHotspotClick?: ((d: UnifiedHotspotData | null) => void) | undefined;
  /** Camera pulled out past the globe → hand over to the cosmic zoom. */
  onZoomFar?: ((altitudeMetres: number) => void) | undefined;
  /** Escala real de la vista, para la barra de escala y la pista de zoom. */
  onViewScale?: ((scale: ViewScale | null) => void) | undefined;
  /** Botones de acercar/alejar de la barra de escala. */
  onZoomControls?: ((controls: { zoomIn: () => void; zoomOut: () => void } | null) => void) | undefined;
  onReady?: ((navigateFn: (lat: number, lng: number, altitude: number) => void) => void) | undefined;
  externalMarkers?: (UnifiedHotspotData[]) | undefined;
  kpIndex?: (number) | undefined;
  earthquakes?: (Earthquake[]) | undefined;
  nasaEvents?: (NasaEvent[]) | undefined;
  sightings?: (UAPSighting[]) | undefined;
  flights?: (Flight[]) | undefined;
  ships?: (Ship[]) | undefined;
  satellites?: ({ id: string; name: string; lat: number; lon: number; altKm: number }[]) | undefined;
  rainTileUrl?: (string | null) | undefined;
  /** Fotogramas del radar de las últimas dos horas (animación del globo). */
  radarFrames?: ({ time: number; url: string }[]) | undefined;
  surfaceWeather?: (SurfaceWeatherPoint[]) | undefined;
  fires?: (FireDetection[]) | undefined;
  auroraCells?: ({ lat: number; lon: number; probability: number }[]) | undefined;
  cables?: (SubmarineCable[]) | undefined;
  bitcoinNodes?: (BitcoinNode[]) | undefined;
  gdeltEvents?: (GdeltEvent[]) | undefined;
  /** Sucesos de violencia de las últimas 48 h (GDELT). */
  conflictEvents?: (ConflictEvent[]) | undefined;
  iss?: (IssPosition | null) | undefined;
  ionosphere?: (IonosphereMesh | null) | undefined;
  vanAllen?: (VanAllenBelts | null) | undefined;
  solarWind?: (SolarWind | null) | undefined;
  cameras?: (PlacedCamera[]) | undefined;
  environment?: (EnvironmentGrid | null) | undefined;
}

function GlobeFallback() {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black">
      <span className="text-[10px] uppercase tracking-[0.3em] text-cyan-400/70 animate-pulse">
        Initializing GIS engine…
      </span>
    </div>
  );
}

export function HybridGlobe({
  layers,
  onHotspotClick,
  onZoomFar,
  onViewScale,
  onZoomControls,
  onReady,
  externalMarkers,
  kpIndex = 0,
  earthquakes = [],
  nasaEvents = [],
  sightings = [],
  flights = [],
  ships = [],
  satellites: satellitesProp,
  rainTileUrl = null,
  radarFrames = [],
  surfaceWeather = [],
  fires = [],
  auroraCells = [],
  cables = [],
  bitcoinNodes = [],
  gdeltEvents = [],
  conflictEvents = [],
  iss = null,
  ionosphere = null,
  vanAllen = null,
  solarWind = null,
  cameras = [],
  environment = null,
}: HybridGlobeProps) {
  const isMobile = useIsMobile();
  const [flyTo, setFlyTo] = useState<{ lat: number; lon: number; alt: number } | null>(null);
  const fallbackSatellites = useSatellites(
    !isMobile && layers.has("satellites") && !satellitesProp,
  );
  const satellites = satellitesProp?.length ? satellitesProp : fallbackSatellites;
  const { outages } = useInternetOutages(layers.has("internetOutages"));
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  const cesiumNavigate = useCallback((lat: number, lng: number, altitude: number) => {
    // react-globe.gl altitude is in earth radii; Cesium expects metres.
    setFlyTo({ lat, lon: lng, alt: Math.max(150_000, altitude * 6_371_000) });
  }, []);

  // Single unified engine (Cesium) on every device.
  useEffect(() => {
    onReadyRef.current?.(cesiumNavigate);
  }, [cesiumNavigate]);

  return (
    <div className="relative w-full h-full">
      <Suspense fallback={<GlobeFallback />}>
        <CesiumGlobe
          envLayers={layers}
          onHotspotClick={onHotspotClick}
          onZoomFar={onZoomFar}
          onViewScale={onViewScale}
          onZoomControls={onZoomControls}
          sightings={sightings}
          flyTo={flyTo}
          kpIndex={layers.has("solarActivity") ? kpIndex : 0}
          earthquakes={layers.has("earthquakes") ? earthquakes : []}
          nasaEvents={layers.has("wildfires") ? nasaEvents : []}
          flights={layers.has("airTraffic") ? flights : []}
          ships={layers.has("marineTraffic") ? ships : []}
          satellites={layers.has("satellites") ? satellites : []}
          outages={layers.has("internetOutages") ? outages : []}
          rainTileUrl={rainTileUrl}
          radarFrames={radarFrames}
          surfaceWeather={surfaceWeather}
          fires={fires}
          auroraCells={auroraCells}
          cables={cables}
          bitcoinNodes={bitcoinNodes}
          gdeltEvents={gdeltEvents}
          conflictEvents={layers.has("conflictZones") ? conflictEvents : []}
          iss={layers.has("iss") ? iss : null}
          ionosphere={layers.has("ionosphere") ? ionosphere : null}
          vanAllen={layers.has("vanAllen") ? vanAllen : null}
          solarWind={layers.has("heliosphere") ? solarWind : null}
          cameras={cameras}
          environment={environment}
        />
      </Suspense>
    </div>
  );
}
