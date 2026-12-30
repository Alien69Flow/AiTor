import { createAppKit } from "@reown/appkit/react";
import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { base, polygon, mainnet, type AppKitNetwork } from "@reown/appkit/networks";

/** Public Reown (WalletConnect) project id — safe to ship in the bundle. */
export const REOWN_PROJECT_ID = "ced40e4d52234c471808977208586c7e";

export const networks = [base, polygon, mainnet] as [AppKitNetwork, ...AppKitNetwork[]];

export const wagmiAdapter = new WagmiAdapter({
  projectId: REOWN_PROJECT_ID,
  networks,
  ssr: false,
});

export const wagmiConfig = wagmiAdapter.wagmiConfig;

let initialized = false;
let appKit: ReturnType<typeof createAppKit> | undefined;

export function initAppKit() {
  if (typeof window === "undefined" || initialized) return;
  initialized = true;
  appKit = createAppKit({
    adapters: [Object.assign(wagmiAdapter, {namespace: "eip155" as const, adapterType: wagmiAdapter.adapterType ?? "wagmi"})],
    networks,
    projectId: REOWN_PROJECT_ID,
    defaultNetwork: base,
    metadata: {
      name: "AI Tor · AlienFlowSpace DAO",
      description: "Neural intelligence core — Sovereign Nexus access",
      url: typeof window !== "undefined" ? window.location.origin : "https://aitor.alienflow.space",
      icons: ["https://aitor.alienflow.space/icon-512.png"],
    },
    features: { analytics: false, email: false, socials: [] },
    themeMode: "dark",
    themeVariables: {
      "--w3m-accent": "#69af00",
      "--w3m-border-radius-master": "2px",
    },
  });
}

export function openWalletModal(options?: Parameters<NonNullable<typeof appKit>["open"]>[0]) {
  initAppKit();
  return appKit?.open(options);
}
