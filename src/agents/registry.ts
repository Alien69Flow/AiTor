import { chooseSkill } from "./routing";
import type { Skill, SkillRegistry } from "./types";

/**
 * El registro donde viven las skills. Inscribir dos veces la misma id es un
 * error de programación, no un caso a resolver en silencio: el orquestador
 * despacharía una de las dos al azar.
 */
export function createSkillRegistry(skills: readonly Skill[] = []): SkillRegistry {
  const byId = new Map<string, Skill>();

  const registry: SkillRegistry = {
    register(skill: Skill): void {
      if (byId.has(skill.id)) throw new Error(`skill duplicada: ${skill.id}`);
      byId.set(skill.id, skill);
    },
    list(): Skill[] {
      return [...byId.values()];
    },
    resolve(question: string): Skill | null {
      return chooseSkill([...byId.values()], question);
    },
  };

  for (const skill of skills) registry.register(skill);

  return registry;
}
