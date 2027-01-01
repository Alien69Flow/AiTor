import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (path) => readFileSync(resolve(root, path), "utf8");

/**
 * Los dos proyectos, por su nombre.
 *
 * `DB_REF` es base de datos, migraciones **e identidad**: hoy las tres viven en
 * el mismo proyecto, y eso lo dicen `config.toml`, las `AUTH_*` de la app y el
 * bot. `FUNCTIONS_REF` es sólo las Edge Functions, que se despliegan con el ref
 * escrito en el comando.
 */
const DB_REF = "pnyigikagdxqaogbiift";
const FUNCTIONS_REF = "wkdtvrxavkhbifjtvvdw";

/**
 * El ref de Supabase que declara una constante en `text`.
 *
 * Recorta la declaración —del nombre al `;`—, así que vale igual cuando el
 * valor va en la misma línea que cuando la URL cae detrás de sus fallbacks
 * `||` en las líneas siguientes. Exige **un solo** ref: dos no son una
 * respuesta, y sin ninguno o sin `;` no hay declaración que leer; en los tres
 * casos lanza en vez de devolver la primera o `null`. Sin `new RegExp` con el
 * nombre dentro: eso pide doble escape y CodeQL lo marca como escape inútil.
 */
const constant = (text, name) => {
  const at = text.indexOf(`${name} =`);
  if (at < 0) throw new Error(`no encuentro «${name} =»`);
  const end = text.indexOf(";", at);
  if (end < 0) throw new Error(`la declaración de ${name} no acaba en «;»`);
  const refs = [
    ...new Set(
      [...text.slice(at, end).matchAll(/https:\/\/([a-z0-9]+)\.supabase\.co/g)].map(
        (match) => match[1],
      ),
    ),
  ];
  if (refs.length !== 1) throw new Error(`${name} declara ${refs.length} refs`);
  return refs[0];
};

describe("constant", () => {
  it("lee el ref cuando la URL cae líneas abajo, detrás de los || de entorno", () => {
    const text = [
      "const AUTH_URL =",
      ...Array.from({ length: 20 }, (_, i) => `  process.env.FALLBACK_${i} ||`),
      `  'https://${DB_REF}.supabase.co';`,
    ].join("\n");
    // La URL empieza más allá de los 400 caracteres que miraba la versión
    // anterior: con esa ventana no llegaba y devolvía `null`.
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

/** El default con el que un script despliega: `SUPABASE_PROJECT_REF` o su literal. */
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
    // Si coincidieran, `db push` y `functions deploy` volverían a pisarse.
    expect(FUNCTIONS_REF).not.toBe(configRef);
  });

  it("edge:deploy despliega con el ref de funciones explícito, no con config.toml", () => {
    const script = pkg.scripts["edge:deploy"];
    expect(script).toContain(`--project-ref ${FUNCTIONS_REF}`);
    expect(script).not.toContain(configRef);
  });

  it("el despliegue paralelo al proyecto propio lleva su ref explícito", () => {
    expect(pkg.scripts["edge:deploy:own"]).toContain(`--project-ref ${DB_REF}`);
    expect(pkg.scripts["edge:check:own"]).toContain(`https://${DB_REF}.supabase.co`);
  });

  it("los scripts de despliegue usan el de funciones por defecto", () => {
    // El default, no una mención: la cabecera de `deploy-all.mjs` ya nombra
    // `wkdt…` en un comentario, así que un `toContain` pasaría sin el default.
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
    // Las constantes, no los comentarios: client.ts nombra los dos refs al
    // explicarse, así que un `toContain` pasaría cambiando la de auth.
    expect(constant(client, "DATA_URL_FALLBACK")).toBe(FUNCTIONS_REF);
    // Base de datos e identidad son el mismo proyecto hoy; si se separan, este
    // literal deja de ser cierto y el test tendrá que pedir uno propio.
    expect(constant(client, "AUTH_URL_FALLBACK")).toBe(DB_REF);
    expect(constant(read("api/mcp.ts"), "const AUTH_URL")).toBe(DB_REF);
    expect(constant(read("api/league.ts"), "const AUTH_URL")).toBe(DB_REF);
  });
});
