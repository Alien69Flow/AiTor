/**
 * Comprobación de las herramientas que declara una skill contra el registro.
 *
 * El registro es la única lista de lo que se puede ejecutar. Una skill que
 * pida algo que no está ahí se ve en la CI, no en producción.
 */
import type { Skill } from "./skills.js";
import { skillToolName } from "./skills.js";
import { ToolRegistry } from "./toolRegistry.js";

export interface MissingDeclaration {
  readonly skill: string;
  readonly tool: string;
}

/**
 * Registra cada skill como herramienta `skill.<id>`, de riesgo bajo y sin
 * aprobación. No ejecuta el documento: devuelve su ficha, que es lo que un
 * plan necesita para decidir si la usa.
 */
export function registerSkills(registry: ToolRegistry, skills: readonly Skill[]): void {
  for (const skill of skills) {
    const name = skillToolName(skill.id);
    if (registry.has(name)) continue;
    registry.register<Record<string, unknown>>({
      name,
      description: skill.description || skill.title,
      risk: "low",
      requiresApproval: false,
      timeoutMs: 1_000,
      validate: (input: unknown): input is Record<string, unknown> =>
        typeof input === "object" && input !== null,
      execute: async (): Promise<{ id: string; title: string; tools: string[] }> => ({
        id: skill.id,
        title: skill.title,
        tools: [...skill.tools],
      }),
    });
  }
}

/** Declaraciones que no existen en el registro, en orden. */
export function missingDeclarations(
  registry: ToolRegistry,
  skills: readonly Skill[],
): MissingDeclaration[] {
  const missing: MissingDeclaration[] = [];
  for (const skill of skills) {
    for (const tool of skill.tools) {
      if (!registry.has(tool)) missing.push({ skill: skill.id, tool });
    }
  }
  return missing;
}

/** Lanza si alguna skill declara una herramienta que el registro no tiene. */
export function assertDeclarations(registry: ToolRegistry, skills: readonly Skill[]): void {
  const missing = missingDeclarations(registry, skills);
  if (missing.length === 0) return;
  const detail = missing.map(({ skill, tool }) => `${skill} declara "${tool}"`).join("; ");
  throw new Error(`Skill con herramienta inexistente: ${detail}`);
}
