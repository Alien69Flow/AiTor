import { requirePresent } from "../lib/require-present";
import { useCallback, useEffect, useState } from "react";
import BBOXES from "@/integrations/worldmonitor/shared/country-bboxes.json";
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY as KEY,
} from "@/integrations/supabase/client";

export interface OutageEvent {
  code: string;
  name: string;
  events: number;
  score: number;
  lat: number;
  lon: number;
}

/** Raw row of the `globe-feeds?feed=outages` edge function. */
interface RawOutage {
  code?: (string) | undefined;
  name?: (string) | undefined;
  events?: (number) | undefined;
  score?: (number) | undefined;
}

function centroid(code: string): [number, number] | null {
  const box = (BBOXES as Record<string, number[]>)[code];
  if (!box || box.length !== 4) return null;
  // [minLat, minLon, maxLat, maxLon]
  return [(requirePresent(box[0]) + requirePresent(box[2])) / 2, (requirePresent(box[1]) + requirePresent(box[3])) / 2];
}

export function useInternetOutages(enabled = true) {
  const [outages, setOutages] = useState<OutageEvent[]>([]);
  const [error, setError] = useState<string | null>(null);

  const fetchOutages = useCallback(async () => {
    try {
      const res = await fetch(`/api/services/globe-feeds?feed=outages`, {
        headers: { apikey: KEY, Authorization: `Bearer ${KEY}` },
      });
      const json = await res.json();
      const mapped = ((json?.outages ?? []) as RawOutage[])
        .map((o) => {
          const c = o.code ? centroid(o.code) : null;
          return c ? ({ ...o, lat: c[0], lon: c[1] } as OutageEvent) : null;
        })
        .filter((o): o is OutageEvent => o !== null);
      setOutages(mapped);
      setError(json?.error ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "outage feed unavailable");
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    fetchOutages();
    const id = setInterval(fetchOutages, 900_000);
    return () => clearInterval(id);
  }, [enabled, fetchOutages]);

  return { outages, error, refresh: fetchOutages };
}