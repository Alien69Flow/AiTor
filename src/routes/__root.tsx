import { useEffect, type ReactNode } from 'react';
import { createRootRouteWithContext, HeadContent, Outlet, Scripts, useRouter, type ErrorComponentProps } from '@tanstack/react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import { Analytics } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/toaster';
import { Toaster as Sonner } from '@/components/ui/sonner';
import { Web3Provider } from '@/components/web3/Web3Provider';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { TelegramArrivalNotice } from '@/components/TelegramBridge';
import NotFound from '@/pages/NotFound';
import { reportLovableError } from '@/lib/lovable-error-reporting';
import { reloadOnceForStaleChunk } from '@/lib/lazy-retry';
import appCss from '../styles.css?url';
export const Route = createRootRouteWithContext<{queryClient: QueryClient}>()({
 head: () => ({
  "meta": [
    {
      "charSet": "UTF-8"
    },
    {
      "name": "viewport",
      "content": "width=device-width, initial-scale=1.0, viewport-fit=cover"
    },
    {
      "name": "theme-color",
      "content": "#0a0f14"
    },
    {
      "name": "color-scheme",
      "content": "dark"
    },
    {
      "name": "msapplication-TileImage",
      "content": "/icon-192.png"
    },
    {
      "name": "description",
      "content": "Multi-oracle AI intelligence hub for real-time OSINT, global monitoring, blockchain analytics, and decentralized research. Powered by ΔlieπFlΦw DAO."
    },
    {
      "name": "author",
      "content": "AlienFlow"
    },
    {
      "name": "google-site-verification",
      "content": "h4LHUD34Z2vfhn5t9ExkavdAYaqMeJHRKnfAKN_kM0s"
    },
    {
      "property": "og:type",
      "content": "website"
    },
    {
      "property": "og:url",
      "content": "https://aitor.alienflow.space"
    },
    {
      "property": "og:title",
      "content": "Ai Tor — Real-Time AI Intelligence Terminal & Web3 DAO"
    },
    {
      "property": "og:description",
      "content": "Multi-oracle AI intelligence hub for real-time OSINT, global monitoring, blockchain analytics, and decentralized research. Powered by ΔlieπFlΦw DAO."
    },
    {
      "property": "og:image",
      "content": "https://aitor.alienflow.space/og-ai-tor.png"
    },
    {
      "property": "og:image:width",
      "content": "1200"
    },
    {
      "property": "og:image:height",
      "content": "630"
    },
    {
      "property": "og:image:alt",
      "content": "Ai Tor — terminal de inteligencia en tiempo real de ΔlieπFlΦw DAO"
    },
    {
      "name": "twitter:card",
      "content": "summary_large_image"
    },
    {
      "name": "twitter:site",
      "content": "@AlienFlow"
    },
    {
      "name": "twitter:title",
      "content": "Ai Tor — Real-Time AI Intelligence Terminal & Web3 DAO"
    },
    {
      "name": "twitter:description",
      "content": "Multi-oracle AI intelligence hub for real-time OSINT, global monitoring, blockchain analytics, and decentralized research. Powered by ΔlieπFlΦw DAO."
    },
    {
      "name": "twitter:image",
      "content": "https://aitor.alienflow.space/og-ai-tor.png"
    },
    {
      "title": "Ai Tor — Real-Time AI Intelligence Terminal & Web3 DAO"
    }
  ],
  "links": [
    {
      "rel": "stylesheet",
      "href": appCss
    },
    {
      "rel": "icon",
      "href": "/favicon.svg",
      "type": "image/svg+xml"
    },
    {
      "rel": "icon",
      "href": "/favicon.ico",
      "sizes": "16x16 32x32 48x48 64x64 128x128 256x256"
    },
    {
      "rel": "apple-touch-icon",
      "href": "/apple-touch-icon.png",
      "sizes": "180x180"
    },
    {
      "rel": "manifest",
      "href": "/manifest.webmanifest"
    },
    {
      "rel": "preconnect",
      "href": "https://fonts.googleapis.com"
    },
    {
      "rel": "preconnect",
      "href": "https://fonts.gstatic.com",
      "crossOrigin": "anonymous"
    },
    {
      "href": "https://fonts.googleapis.com/css2?family=Exo:wght@300;400;500;600;700&family=JetBrains+Mono:wght@300;400;500;600;700&display=swap",
      "rel": "stylesheet"
    },
    {
      "rel": "preconnect",
      "href": "https://fonts.cdnfonts.com",
      "crossOrigin": "anonymous"
    }
  ],
  "scripts": [
    {
      "type": "application/ld+json",
      "children": "{\n        \"@context\": \"https://schema.org\",\n        \"@type\": \"Organization\",\n        \"name\": \"AlienFlow DAO\",\n        \"alternateName\": \"ΔlieπFlΦw $pac€ DAO\",\n        \"url\": \"https://aitor.alienflow.space\",\n        \"logo\": \"https://aitor.alienflow.space/icon-512.png\",\n        \"sameAs\": [\n          \"https://github.com/Alien69Flow\",\n          \"https://alienflow.space\",\n          \"https://alienflowspace.gitbook.io/DAO\"\n        ]\n      }"
    },
    {
      "src": "https://telegram.org/js/telegram-web-app.js",
      "defer": true
    }
  ]
}), shellComponent: RootShell, component: RootComponent,
 notFoundComponent: NotFound, errorComponent: RootError
});
function RootShell({children}: {children: ReactNode}) { return <html lang="es" suppressHydrationWarning><head><HeadContent /></head><body>{children}<Scripts /></body></html>; }
function RootComponent() {
 const {queryClient}=Route.useRouteContext();
 // ported from main.tsx: preserve single-reload stale chunk recovery.
 useEffect(()=>{const listener=()=>reloadOnceForStaleChunk();window.addEventListener('vite:preloadError',listener);return ()=>window.removeEventListener('vite:preloadError',listener)},[]);
 return <HelmetProvider><QueryClientProvider client={queryClient}><Web3Provider><TooltipProvider><Toaster/><Sonner/><TelegramArrivalNotice/><ErrorBoundary><Outlet/></ErrorBoundary><Analytics/><SpeedInsights/></TooltipProvider></Web3Provider></QueryClientProvider></HelmetProvider>;
}
function RootError({error,reset}: ErrorComponentProps) {
 const router=useRouter();
 useEffect(()=>{console.error(error);reportLovableError(error,{boundary:'tanstack_root_error_component'})},[error]);
 return <main className="min-h-dvh bg-background text-foreground flex items-center justify-center"><section className="rounded-xl border border-border p-6"><h1>Esta página no pudo cargarse</h1><button className="bg-primary text-primary-foreground p-2" onClick={()=>{void router.invalidate();reset()}}>Reintentar</button><a href="/">Ir al inicio</a></section></main>;
}
