import { requirePresent } from "../lib/require-present";
import { useState, useEffect, useCallback } from "react";

export interface Earthquake {
  id: string;
  lat: number;
  lon: number;
  magnitude: number;
  place: string;
  time: number;
  depth: number;
  url: string;
}

/** One feature of the USGS GeoJSON summary feed. */
interface UsgsFeature {
  id?: (string) | undefined;
  geometry?: { coordinates?: [number, number, number] };
  properties?: { mag?: number; place?: string; time?: number; url?: string };
}

const USGS_URL = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson";

export function useEarthquakes(intervalMs = 300_000) {
  const [earthquakes, setEarthquakes] = useState<Earthquake[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch(USGS_URL);
      if (!res.ok) throw new Error("USGS fetch failed");
      const json = await res.json();
      const quakes: Earthquake[] = ((json.features ?? []) as UsgsFeature[]).map((f) => ({
        id: requirePresent(f.id),
        lat: requirePresent(requirePresent(requirePresent(f.geometry).coordinates)[1]),
        lon: requirePresent(requirePresent(requirePresent(f.geometry).coordinates)[0]),
        magnitude: requirePresent(f.properties).mag || 0,
        place: requirePresent(f.properties).place || "Unknown",
        time: requirePresent(requirePresent(f.properties).time),
        depth: requirePresent(requirePresent(f.geometry).coordinates)[2] || 0,
        url: requirePresent(f.properties).url || "",
      }));
      setEarthquakes(quakes);
    } catch (e) {
      console.warn("USGS earthquake fetch failed:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
    const id = setInterval(fetchData, intervalMs);
    return () => clearInterval(id);
  }, [fetchData, intervalMs]);

  return { earthquakes, loading };
}
