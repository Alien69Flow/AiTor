// Weather Grid - Dynamic 7x7 grid sampling
// Sampling atmospheric data around user's location or specified coordinates
import { guardPublic } from "./shared/guard.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// One sample of the grid: OpenWeather `/data/2.5/weather` fields, flattened.
interface GridWeatherCell {
  lat: number;
  lon: number;
  temp: number | null;
  humidity: number | null;
  pressure: number | null;
  clouds: number | null;
  windSpeed: number | null;
  windDir: number | null;
  weather: string | null;
  description: string | null;
  visibility: number | null;
  icon: string | null;
  cityName: string | null;
}

// Default: Zaragoza center coordinates
const DEFAULT_CENTER = { lat: 41.6561, lon: -0.8773 };
const GRID_SIZE = 7; // 7x7 grid
const GRID_SPREAD = 2.0; // degrees spread in each direction

// Una rejilla son 49 llamadas: caché 10 min por centro redondeado para no
// agotar el límite gratuito de 60/min con recargas del globo.
const gridCache = new Map<string, { at: number; body: string }>();
const KEY = process.env["OPENWEATHER_API_KEY"];

const handler = (async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  
  const blocked = guardPublic(req, corsHeaders, 300); // 5 min cache
  if (blocked) return blocked;
  
  if (!KEY) {
    return new Response(JSON.stringify({ error: "OPENWEATHER_API_KEY missing" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  
  try {
    // Get center coordinates from request body or use default
    let center = DEFAULT_CENTER;
    
    try {
      const body = await req.json();
      if (body?.lat && body?.lon) {
        center = {
          lat: parseFloat(body.lat),
          lon: parseFloat(body.lon),
        };
      }
    } catch {
      // Body parsing failed, use default
    }
    
    const gridKey = `${center.lat.toFixed(1)},${center.lon.toFixed(1)}`;
    const cachedGrid = gridCache.get(gridKey);
    if (cachedGrid && Date.now() - cachedGrid.at < 600_000) {
      return new Response(cachedGrid.body, { headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "public, max-age=600, s-maxage=600, stale-while-revalidate=1800" } });
    }
    // Generate 7x7 grid coordinates around center
    const grid: { lat: number; lon: number }[] = [];
    const step = (GRID_SPREAD * 2) / (GRID_SIZE - 1);
    
    for (let i = 0; i < GRID_SIZE; i++) {
      for (let j = 0; j < GRID_SIZE; j++) {
        const lat = center.lat - GRID_SPREAD + (i * step);
        const lon = center.lon - GRID_SPREAD + (j * step);
        grid.push({ lat: Math.round(lat * 1000) / 1000, lon: Math.round(lon * 1000) / 1000 });
      }
    }
    
    // Fetch weather for all grid points (batch requests with rate limiting)
    const weatherData: Array<GridWeatherCell | null> = [];
    
    for (const point of grid) {
      try {
        const url = `https://api.openweathermap.org/data/2.5/weather?lat=${point.lat}&lon=${point.lon}&appid=${KEY}&units=metric`;
        const response = await fetch(url);
        
        if (!response.ok) {
          weatherData.push(null);
          continue;
        }
        
        const data = await response.json();
        weatherData.push({
          lat: point.lat,
          lon: point.lon,
          temp: data.main?.temp ?? null,
          humidity: data.main?.humidity ?? null,
          pressure: data.main?.pressure ?? null,
          clouds: data.clouds?.all ?? null,
          windSpeed: data.wind?.speed ?? null,
          windDir: data.wind?.deg ?? null,
          weather: data.weather?.[0]?.main ?? null,
          description: data.weather?.[0]?.description ?? null,
          visibility: data.visibility ?? null,
          icon: data.weather?.[0]?.icon ?? null,
          cityName: data.name ?? null,
        });
        
        // Rate limit: wait 50ms between requests
        await new Promise(resolve => setTimeout(resolve, 50));
      } catch {
        weatherData.push(null);
      }
    }
    
    // Filter out failed requests
    const validData = weatherData.filter((cell): cell is GridWeatherCell => cell !== null);
    
    // Calculate grid statistics
    const temps = validData.map(d => d.temp).filter((t): t is number => t !== null);
    const humidities = validData.map(d => d.humidity).filter((h): h is number => h !== null);
    const pressures = validData.map(d => d.pressure).filter((p): p is number => p !== null);
    const windSpeeds = validData.map(d => d.windSpeed).filter((w): w is number => w !== null);
    
    const stats = {
      avgTemp: temps.length ? Math.round((temps.reduce((a, b) => a + b, 0) / temps.length) * 10) / 10 : null,
      minTemp: temps.length ? Math.min(...temps) : null,
      maxTemp: temps.length ? Math.max(...temps) : null,
      avgHumidity: humidities.length ? Math.round(humidities.reduce((a, b) => a + b, 0) / humidities.length) : null,
      avgPressure: pressures.length ? Math.round(pressures.reduce((a, b) => a + b, 0) / pressures.length) : null,
      avgWindSpeed: windSpeeds.length ? Math.round(windSpeeds.reduce((a, b) => a + b, 0) / windSpeeds.length * 10) / 10 : null,
      centerTemp: validData[24]?.temp ?? null,
      centerWeather: validData[24]?.weather ?? null,
      centerCity: validData[24]?.cityName ?? null,
    };
    
    const gridBody = JSON.stringify({
      gridSize: GRID_SIZE,
      center,
      spread: GRID_SPREAD,
      grid: validData,
      stats,
      timestamp: new Date().toISOString(),
    });
    // Solo se cachea una rejilla utilizable: guardar la vacía tras un fallo o
    // cuota de OpenWeather impediría recuperarla durante diez minutos.
    const usable = validData.length > 0;
    if (usable) gridCache.set(gridKey, { at: Date.now(), body: gridBody });
    return new Response(gridBody, {
      headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": usable ? "public, max-age=600, s-maxage=600, stale-while-revalidate=1800" : "no-store" },
    });
    
  } catch (err) {
    console.error("Weather grid error:", err);
    return new Response(JSON.stringify({
      error: "Failed to fetch weather grid",
      timestamp: new Date().toISOString(),
    }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

export default handler;
