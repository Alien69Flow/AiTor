import { describe, expect, it } from "vitest";
import { resolveProjectConfig } from "./edge-check-config.mjs";

const clientText = `
const DATA_URL_FALLBACK = 'https://dataref.supabase.co';
const DATA_KEY_FALLBACK = 'data-key';
const AUTH_URL_FALLBACK = 'https://ownref.supabase.co';
const AUTH_KEY_FALLBACK = 'own-key';
`;

describe("edge check project config", () => {
  it("sin override usa la pareja de datos", () => {
    expect(resolveProjectConfig({ clientText })).toEqual({ url: "https://dataref.supabase.co", key: "data-key" });
  });
  it("edge:check:own no hereda la clave vieja de .env.local", () => {
    expect(resolveProjectConfig({
      processEnv: { VITE_SUPABASE_URL: "https://ownref.supabase.co" },
      fileEnv: { VITE_SUPABASE_PUBLISHABLE_KEY: "data-key" },
      clientText,
    })).toEqual({ url: "https://ownref.supabase.co", key: "own-key" });
  });
  it("una pareja explícita manda", () => {
    expect(resolveProjectConfig({
      processEnv: { VITE_SUPABASE_URL: "https://ownref.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY: "explicit" },
      clientText,
    }).key).toBe("explicit");
  });
});
