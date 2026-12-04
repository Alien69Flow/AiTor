import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (path) => readFileSync(resolve(root, path), "utf8");

const DB_REF = "pnyigikagdxqaogbiift";
const FUNCTIONS_REF = "wkdtvrxavkhbifjtvvdw";

// LÓGICA ANTERIOR, tal cual estaba: ventana de 400 caracteres, primera
// `https://` y `split`, y `null` cuando no encuentra. Solo cambia que recibe el
// texto en vez de una ruta, para comparar la misma lógica.
const constant = (text, name) => {
  const at = text.indexOf(`${name} =`);
  if (at < 0) return null;
  const after = text.slice(at, at + 400);
  const start = after.indexOf("https://");
  if (start < 0) return null;
  return after.slice(start + "https://".length).split(".supabase.co")[0];
};

describe("constant", () => {
  it("lee el ref cuando la URL cae líneas abajo, detrás de los || de entorno", () => {
    const text = [
      "const AUTH_URL =",
      ...Array.from({ length: 20 }, (_, i) => `  process.env.FALLBACK_${i} ||`),
      `  'https://${DB_REF}.supabase.co';`,
    ].join("\n");
    expect(text.indexOf("https://")).toBeGreaterThan(400);
    expect(constant(text, "const AUTH_URL")).toBe(DB_REF);
  });

  it("lanza si la declaración tiene dos refs distintos, en vez de elegir uno", () => {
    const text = [
      "const AUTH_URL =",
      "  process.env.AUTH_SUPABASE_URL ||",
      `  "https://${DB_REF}.supabase.co" ||`,
      `  "https://${FUNCTIONS_REF}.supabase.co";`,
    ].join("\n");
    expect(() => constant(text, "const AUTH_URL")).toThrow();
  });

  it("lanza si no hay URL o si falta el «;», en vez de devolver null", () => {
    expect(() => constant("const AUTH_URL = process.env.AUTH_SUPABASE_URL;", "const AUTH_URL")).toThrow();
    expect(() => constant(`const AUTH_URL = "https://${DB_REF}.supabase.co"\n`, "const AUTH_URL")).toThrow();
  });
});

const deployRef = (path) =>
  read(path).match(/const PROJECT_REF = process\.env\.SUPABASE_PROJECT_REF \|\| "([a-z0-9]+)"/)?.[1];

const configRef = read("supabase/config.toml").match(/project_id\s*=\s*"([a-z0-9]+)"/)?.[1];
const pkg = JSON.parse(read("package.json"));

describe("ref de Supabase por trabajo", () => {
  it("config.toml declara el proyecto de base de datos, el de las migraciones", () => {
    expect(configRef).toBe(DB_REF);
  });

  it("el bot llama a las funciones, que viven en el de funciones", () => {
    expect(constant(read("api/telegram-webhook.ts"), "const SUPABASE_URL")).toBe(FUNCTIONS_REF);
    expect(FUNCTIONS_REF).not.toBe(configRef);
  });

  it("edge:deploy despliega con el ref de funciones explícito, no con config.toml", () => {
    const script = pkg.scripts["edge:deploy"];
    expect(script).toContain(`--project-ref ${FUNCTIONS_REF}`);
    expect(script).not.toContain(configRef);
  });

  it("los scripts de despliegue usan el de funciones por defecto", () => {
    expect(deployRef("scripts/deploy-all.mjs")).toBe(FUNCTIONS_REF);
    expect(deployRef("scripts/deploy-chat.mjs")).toBe(FUNCTIONS_REF);
  });

  it("cada --project-ref de la documentación es el de funciones", () => {
    const doc = read("docs/edge-functions.md");
    const targets = [...doc.matchAll(/--project-ref\s+([a-z0-9]+)/g)].map((match) => match[1]);
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.every((ref) => ref === FUNCTIONS_REF)).toBe(true);
  });

  it("la identidad sigue en su proyecto y el cliente de funciones en el de funciones", () => {
    const client = read("src/integrations/supabase/client.ts");
    expect(constant(client, "DATA_URL_FALLBACK")).toBe(FUNCTIONS_REF);
    expect(constant(client, "AUTH_URL_FALLBACK")).toBe(DB_REF);
    expect(constant(read("api/mcp.ts"), "const AUTH_URL")).toBe(DB_REF);
    expect(constant(read("api/league.ts"), "const AUTH_URL")).toBe(DB_REF);
  });
});
