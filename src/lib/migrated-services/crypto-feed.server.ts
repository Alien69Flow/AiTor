import { firecrawlSearch } from "./shared/firecrawl.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

const handler = (async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { action } = await req.json();

    if (action === 'movers') {
      // CoinGecko public API - no key needed
      const res = await fetch(
        'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=50&page=1&sparkline=false&price_change_percentage=24h',
        { headers: { 'Accept': 'application/json' } }
      );
      if (!res.ok) {
        return new Response(JSON.stringify({ success: false, error: `CoinGecko error: ${res.status}` }), {
          status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const coins = await res.json();
      return new Response(JSON.stringify({ success: true, coins }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'news') {
      const firecrawlKey = process.env["FIRECRAWL_API_KEY"];
      if (!firecrawlKey) {
        return new Response(JSON.stringify({ success: false, error: 'Firecrawl not configured' }), {
          status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      // Firecrawl v2: los resultados vienen en `data.web`, no en `data`.
      const reply = await firecrawlSearch(firecrawlKey, {
        query: 'crypto blockchain market news today',
        limit: 15,
        tbs: 'qdr:d',
        sources: ['web'],
      });

      if (!reply.ok) {
        return new Response(
          JSON.stringify({ success: false, error: reply.error || `Firecrawl error: ${reply.status}` }),
          { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const data = (reply.payload as { data?: (unknown) | undefined } | null)?.data ?? null;
      return new Response(
        JSON.stringify({ success: true, count: reply.results.length, results: reply.results, data }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ success: false, error: 'Invalid action' }), {
      status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('crypto-feed error:', error);
    return new Response(JSON.stringify({ success: false, error: error instanceof Error ? error.message : 'Unknown error' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});

export default handler;
