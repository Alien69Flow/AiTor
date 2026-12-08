import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cwd } from "node:process";
import type { ProjectDocument } from "./types";

/**
 * Los documentos que el sub-agente puede citar. Son ficheros reales del
 * repositorio: la cita es una ruta y un rango de líneas que se pueden abrir y
 * comprobar, no una paráfrasis del modelo.
 *
 * Se resuelven desde el directorio de trabajo (la raíz del repo, tanto en el
 * CLI como en los tests) y no desde `import.meta.url`: el transformador de
 * Vitest no conserva esa URL al importar los tests, y `new URL("../../x",
 * import.meta.url)` acababa pidiendo `/src/agents/undefined`.
 */
export const PROJECT_DOCUMENT_PATHS = [
  "AGENTS.md",
  "ROADMAP.md",
  "README.md",
  "AUTOMATIONS.md",
  "Skill.md",
  "docs/banco-evaluacion.md",
  ".github/workflows/ci.yml",
  ".github/workflows/pgtap.yml",
] as const;

export function readRepositoryFile(path: string): string {
  return readFileSync(join(cwd(), path), "utf8");
}

export function loadProjectDocuments(
  paths: readonly string[] = PROJECT_DOCUMENT_PATHS,
): ProjectDocument[] {
  return paths.map((path) => ({ path, text: readRepositoryFile(path) }));
}
