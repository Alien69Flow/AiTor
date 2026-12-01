import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ProjectDocument } from "./types";

/**
 * Los documentos que el sub-agente puede citar. Son ficheros reales del
 * repositorio: la cita es una ruta y un rango de líneas que se pueden abrir y
 * comprobar, no una paráfrasis del modelo.
 */
export const PROJECT_DOCUMENT_PATHS = [
  "AGENTS.md",
  "ROADMAP.md",
  "README.md",
  "AUTOMATIONS.md",
  "Skill.md",
  ".github/workflows/ci.yml",
  ".github/workflows/pgtap.yml",
] as const;

const readRepositoryFile = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");

export function loadProjectDocuments(
  paths: readonly string[] = PROJECT_DOCUMENT_PATHS,
): ProjectDocument[] {
  return paths.map((path) => ({ path, text: readRepositoryFile(path) }));
}
