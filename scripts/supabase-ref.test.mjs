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
 * El ref de Supabase que declara una constante.
 *
 * Recorta la declaración —del nombre al `;`—, así que vale igual cuando el
 * valor va en la misma línea que cuando la URL cae detrás de sus fallbacks
 * `||` en las líneas siguientes. Exige **un solo** ref en la declaración: si
 * hay dos no hay una respuesta, y se lanza en vez de quedarse con la primera.
 * Sin `new RegExp` con el nombre dentro: eso pide doble escape y CodeQL lo
 * marca como escape inútil.
 */
const constant = (path, name) => {
  const text = read(path);
  const at = text.indexOf(`${name} =`);
  if (at < 0) throw new Error(`${path}: no encuentro «${name} =»`);
  const end = text.indexOf(";", at);
  if (end < 0) throw new Error(`${path}: la declaración de ${name} no acaba en «;»`);
  const refs = [
    ...new Set(
      [...text.slice(at, end).matchAll(/https:\/\/([a-z0-9]+)\.supabase\.co/g)].map(
        (match) => match[1],
      ),
    ),
  ];
  if (refs.length !== 1) {
    throw new Error(
      `${path}: ${name} declara ${refs.length} refs (${refs.join(", ") || "ninguno"})`,
    );
  }
  return refs[0];
};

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
    expect(constant("api/telegram-webhook.ts", "const SUPABASE_URL")).toBe(FUNCTIONS_REF);
    // Si coincidieran, `db push` y `functions deploy` volverían a pisarse.
    expect(FUNCTIONS_REF).not.toBe(configRef);
  });

  it("edge:deploy despliega con el ref de funciones explícito, no con config.toml", () => {
    const script = pkg.scripts["edge:deploy"];
    expect(script).toContain(`--project-ref ${FUNCTIONS_REF}`);
    expect(script).not.toContain(configRef);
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
    const client = "src/integrations/supabase/client.ts";
    // Las constantes, no los comentarios: client.ts nombra los dos refs al
    // explicarse, así que un `toContain` pasaría cambiando la de auth.
    expect(constant(client, "DATA_URL_FALLBACK")).toBe(FUNCTIONS_REF);
    // Base de datos e identidad son el mismo proyecto hoy; si se separan, este
    // literal deja de ser cierto y el test tendrá que pedir uno propio.
    expect(constant(client, "AUTH_URL_FALLBACK")).toBe(DB_REF);
    expect(constant("api/mcp.ts", "const AUTH_URL")).toBe(DB_REF);
    expect(constant("api/league.ts", "const AUTH_URL")).toBe(DB_REF);
  });
});
