
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

/** Market block of a Gamma API event; every field is optional upstream. */
interface PolymarketMarket {
  liquidity?: (number | string) | undefined;
  volume24hr?: (number | string) | undefined;
  volume?: (number | string) | undefined;
  bestBid?: (number | null) | undefined;
  bestAsk?: (number | null) | undefined;
  outcomes?: (string | null) | undefined;
  outcomePrices?: (string | null) | undefined;
}

/** Event of the Gamma API as returned by polymarket.com. */
interface PolymarketEvent {
  id?: (number | string) | undefined;
  title?: (string) | undefined;
  description?: (string) | undefined;
  tag?: (string) | undefined;
  endDate?: (string | null) | undefined;
  image?: (string | null) | undefined;
  slug?: (string | null) | undefined;
  markets?: (PolymarketMarket[]) | undefined;
}

/** Coin entry of the CoinGecko `/search/trending` response. */
interface TrendingCoin {
  item?: ({
    id?: string;
    name?: string;
    symbol?: string;
    market_cap_rank?: number;
    thumb?: string;
    small?: string;
    data?: {
      price?: number;
      price_change_percentage_24h?: { usd?: number };
      sparkline?: string;
      market_cap?: number;
      total_volume?: number;
    };
  }) | undefinedparkline?: string;
      market_cap?: number;
      total_volume?: number;
    }) | undefined market_cap?: (number) | undefined;
      total_volume?: (number) | undefined;
    };
  };
}

async function fetchPolymarketEvents() {
  try {
    const res = await fetch("https://gamma-api.polymarket.com/events?closed=false&limit=30&active=true&order=volume24hr&ascending=false");
    if (!res.ok) throw new Error(`Polymarket API error: ${res.status}`);
    const events: PolymarketEvent[] = await res.json();
    return events.map((event) => {
      const market = event.markets?.[0];
      const liquidity = market?.liquidity ?? 0;
      const volume24hr = market?.volume24hr ?? 0;
      const totalVolume = market?.volume ?? 0;
      const bestBid = market?.bestBid ?? null;
      const bestAsk = market?.bestAsk ?? null;
      const spread = bestBid && bestAsk ? (bestAsk - bestBid).toFixed(4) : null;
      const outcomes = market?.outcomes ? JSON.parse(market.outcomes) : null;
      const outcomePrices = market?.outcomePrices ? JSON.parse(market.outcomePrices) : null;
      return {
        id: event.id || crypto.randomUUID(),
        title: event.title || "Unknown Event",
        description: event.description?.substring(0, 200) || "",
        category: event.tag || "General",
        outcomes: outcomes,
        outcomePrices: outcomePrices,
        liquidity: liquidity,
        volume24hr: volume24hr,
        totalVolume: totalVolume,
        bestBid: bestBid,
        bestAsk: bestAsk,
        spread: spread,
        endDate: event.endDate || null,
        image: event.image || null,
        slug: event.slug || null,
        source: "polymarket",
      };
    });
  } catch (e) {
    console.error("Polymarket fetch error:", e);
    return [];
  }
}

async function fetchCoinGeckoTrending() {
  try {
    const res = await fetch("https://api.coingecko.com/api/v3/search/trending");
    if (!res.ok) throw new Error(`CoinGecko API error: ${res.status}`);
    const data: { coins?: (TrendingCoin[]) | undefined } = await res.json();
    return (data.coins ?? []).map((c) => ({
      id: c.item?.id || crypto.randomUUID(),
      title: `${c.item?.name} (${c.item?.symbol?.toUpperCase()})`,
      description: `Rank #${c.item?.market_cap_rank || "?"} — trending on CoinGecko`,
      category: "Crypto",
      price: c.item?.data?.price,
      priceChange24h: c.item?.data?.price_change_percentage_24h?.usd,
      sparkline: c.item?.data?.sparkline,
      image: c.item?.thumb || c.item?.small,
      marketCap: c.item?.data?.market_cap,
      volume: c.item?.data?.total_volume,
      source: "coingecko",
    }));
  } catch (e) {
    console.error("CoinGecko fetch error:", e);
    return [];
  }
}

const handler = (async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const action = body.action || "all";
    const ACTIONS = ["all", "polymarket", "trending"];

    // An unknown action used to fall through every branch and answer `{}` with
    // status 200, which looks like an empty feed instead of a bad request.
    if (!ACTIONS.includes(action)) {
      return new Response(
        JSON.stringify({ error: `Acción no soportada: ${action}`, actions: ACTIONS }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const result: { polymarket?: (unknown[]) | undefined; trending?: (unknown[]) | undefined } = {};

    if (action === "polymarket" || action === "all") {
      result.polymarket = await fetchPolymarketEvents();
    }
    if (action === "trending" || action === "all") {
      result.trending = await fetchCoinGeckoTrending();
    }

    return new Response(JSON.stringify(result), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("crypto-signals error:", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

export default handler;
