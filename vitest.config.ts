import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts", "./vitest.setup.ts"],
    environmentOptions: {jsdom: {url: "http://localhost/"}},
    restoreMocks: true,
    testTimeout: 15000,
    include: ["src/**/*.{test,spec}.{ts,tsx}", "tests/**/*.test.{ts,tsx}", "api/**/*.test.{ts,tsx}", "scripts/**/*.test.mjs", "supabase/functions/_shared/**/*.test.ts"],
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
