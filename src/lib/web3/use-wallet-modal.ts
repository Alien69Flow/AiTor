import { useCallback } from "react";
import { openWalletModal } from "./config";
/** The browser initializes Reown; SSR can render wallet controls without opening a modal. */
export function useWalletModal() {
  const open = useCallback((options?: Parameters<typeof openWalletModal>[0]) => openWalletModal(options), []);
  return { open };
}
