import { requirePresent } from "../require-present";
// OpenWeather proxy — keeps OPENWEATHER_API_KEY server-side.
// GET /openweather?lat=..&lon=..  -> current weather JSON
// GET /openweather?points=lat,lon;lat,lon  -> batched array
import { guardPublic } from "./shared/guard.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const KEY = process.env["OPENWEATHER_API_KEY"];

const TILE_LAYERS = new Set([
  "clouds_new",
  "precipitation_new",
  "pressure_new",
  "wind_new",
  "temp_new",
]);

// Caché en memoria 10 min + deduplicación en vuelo: OpenWeather free admite
// 60 llamadas/min y el globo pide muchos puntos parecidos a la vez.
type WeatherPoint = { lat: number; lon: number; clouds: number; rain: number; temp: number | null; wind: number | null; desc: string | null };
const weatherCache = new Map<string, { at: number; value: WeatherPoint }>();
const weatherInFlight = new Map<string, Promise<WeatherPoint | null>>();
async function fetchOne(lat: string, lon: string): Promise<WeatherPoint | null> {
  const cacheKey = `${Number(lat).toFixed(2)},${Number(lon).toFixed(2)}`;
  const hit = weatherCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 600_000) return hit.value;
  const pending = weatherInFlight.get(cacheKey);
  if (pending) return pending;
  const request = fetchOneUpstream(lat, lon).then((value) => {
    if (value) weatherCache.set(cacheKey, { at: Date.now(), value });
    return value;
  }).finally(() => weatherInFlight.delete(cacheKey));
  weatherInFlight.set(cacheKey, request);
  return request;
}
async function fetchOneUpstream(lat: string, lon: string) {
  const url = `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&appid=${KEY}&units=metric`;
  const r = await fetch(url);
  if (!r.ok) return null;
  const d = await r.json();
  return {
    lat: Number(lat),
    lon: Number(lon),
    clouds: d?.clouds?.all ?? 0,
    rain: d?.rain?.["1h"] ?? d?.rain?.["3h"] ?? 0,
    temp: d?.main?.temp ?? null,
    wind: d?.wind?.speed ?? null,
    desc: d?.weather?.[0]?.main ?? null,
  };
}

const handler = (async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const isTile = new URL(req.url).searchParams.has("tile");
  const blocked = guardPublic(req, corsHeaders, isTile ? 900 : 60);
  if (blocked) return blocked;
  try {
    if (!KEY) {
      return new Response(JSON.stringify({ error: "OPENWEATHER_API_KEY missing" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const url = new URL(req.url);

    // Tile proxy: /openweather?tile=clouds_new&z=..&x=..&y=..
    const tile = url.searchParams.get("tile");
    if (tile) {
      if (!TILE_LAYERS.has(tile)) {
        return new Response(JSON.stringify({ error: "unknown tile layer" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const z = Number(url.searchParams.get("z"));
      const x = Number(url.searchParams.get("x"));
      const y = Number(url.searchParams.get("y"));
      if (![z, x, y].every((n) => Number.isInteger(n) && n >= 0) || z > 12) {
        return new Response(JSON.stringify({ error: "invalid tile coords" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const tileRes = await fetch(
        `https://tile.openweathermap.org/map/${tile}/${z}/${x}/${y}.png?appid=${KEY}`,
      );
      if (!tileRes.ok) {
        return new Response(null, { status: tileRes.status, headers: corsHeaders });
      }
      return new Response(tileRes.body, {
        headers: {
          ...corsHeaders,
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=900, s-maxage=900, stale-while-revalidate=1800",
        },
      });
    }

    const points = url.searchParams.get("points");
    if (points) {
      const parsed = points.split(";").map((s) => s.split(",")).filter((p) => p.length === 2);
      // Cap at 60 to respect OWM free tier (60 req/min)
      const capped = parsed.slice(0, 60);
      const out = await Promise.all(capped.map(([la, lo]) => fetchOne(requirePresent(la), requirePresent(lo)).catch(() => null)));
      return new Response(JSON.stringify(out.filter(Boolean)), {
        headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "public, max-age=600, s-maxage=600, stale-while-revalidate=1800" },
      });
    }
    const lat = url.searchParams.get("lat");
    const lon = url.searchParams.get("lon");
    if (!lat || !lon) {
      return new Response(JSON.stringify({ error: "lat/lon or points required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const data = await fetchOne(lat, lon);
    return new Response(JSON.stringify(data), {
      headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "public, max-age=600, s-maxage=600, stale-while-revalidate=1800" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err).slice(0, 200) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
export default handler;
