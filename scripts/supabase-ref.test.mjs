import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (path) => readFileSync(resolve(root, path), "utf8");

/** Proyecto de base de datos, migraciones e identidad: `config.toml`. */
const DB_REF = "pnyigikagdxqaogbiift";
/** Proyecto de las Edge Functions: se despliegan con ref explícito. */
const FUNCTIONS_REF = "wkdtvrxavkhbifjtvvdw";
/** Proyecto de identidad: GoTrue con Google y `profiles`; es el de la base. */
const AUTH_REF = DB_REF;

const configRef = read("supabase/config.toml").match(
  /project_id\s*=\s*"([a-z0-9]+)"/,
)?.[1];
const botRef = read("api/telegram-webhook.ts").match(
  /'(https:\/\/([a-z0-9]+)\.supabase\.co)'/,
)?.[2];
const pkg = JSON.parse(read("package.json"));

/**
 * El ref de la URL que sigue a la constante. Sin regex construido: un
 * `new RegExp` con el nombre dentro necesita doble escape y CodeQL lo marca
 * como escape inútil (10 avisos). Busca el nombre y toma la primera URL de
 * lo que sigue, valga comillas simples o dobles y aunque la línea envuelva.
 */
const constant = (path, name) => {
  const text = read(path);
  const at = text.indexOf(`${name} =`);
  if (at < 0) return null;
  const after = text.slice(at, at + 400);
  const start = after.indexOf("https://");
  if (start < 0) return null;
  return after.slice(start + "https://".length).split(".supabase.co")[0];
};

describe("ref de Supabase por trabajo", () => {
  it("config.toml declara el proyecto de base de datos, el de las migraciones", () => {
    expect(configRef).toBe(DB_REF);
  });

  it("el bot llama a las funciones, que viven en el de funciones", () => {
    expect(botRef).toBe(FUNCTIONS_REF);
    // Si coincidieran, `db push` y `functions deploy` volverían a pisarse.
    expect(botRef).not.toBe(configRef);
  });

  it("edge:deploy despliega con el ref de funciones explícito, no con config.toml", () => {
    const script = pkg.scripts["edge:deploy"];
    expect(script).toContain(`--project-ref ${FUNCTIONS_REF}`);
    expect(script).not.toContain(configRef);
  });

  it("los scripts de despliegue usan el de funciones, no el de config.toml", () => {
    expect(read("scripts/deploy-all.mjs")).toContain(`"${FUNCTIONS_REF}"`);
    // `chat:deploy` tiene su propio default; si alguien lo cambia al de
    // base de datos, desplegaría `chat` donde no hay funciones y la sonda de
    // salud daría 404 sin que este test lo viera.
    const deployChat = read("scripts/deploy-chat.mjs").match(
      /const PROJECT_REF = process\.env\.SUPABASE_PROJECT_REF \|\| "([a-z0-9]+)"/,
    )?.[1];
    expect(deployChat).toBe(FUNCTIONS_REF);
  });

  it("cada --project-ref de la documentación es el de funciones", () => {
    const doc = read("docs/edge-functions.md");
    const targets = [...doc.matchAll(/--project-ref\s+([a-z0-9]+)/g)].map(
      (m) => m[1],
    );
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.every((ref) => ref === FUNCTIONS_REF)).toBe(true);
  });

  it("la identidad sigue en su proyecto y el cliente de funciones en el de funciones", () => {
    const client = "src/integrations/supabase/client.ts";
    // Las constantes, no los comentarios: client.ts nombra los dos refs al
    // explicarse, así que un `toContain` pasaría cambiando la de auth.
    expect(constant(client, "AUTH_URL_FALLBACK")).toBe(AUTH_REF);
    expect(constant(client, "DATA_URL_FALLBACK")).toBe(FUNCTIONS_REF);
    expect(constant("api/mcp.ts", "const AUTH_URL")).toBe(AUTH_REF);
    expect(constant("api/league.ts", "const AUTH_URL")).toBe(AUTH_REF);
    // La base de datos y la identidad comparten proyecto a propósito: es el
    // que tiene `auth.users`, `profiles` y las tablas que migra `db push`.
    expect(configRef).toBe(AUTH_REF);
  });
});
