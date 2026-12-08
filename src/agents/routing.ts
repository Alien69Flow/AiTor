import { tokenize } from "./knowledge";
import type { Skill } from "./types";

/**
 * Enrutado por recuperación entre varias skills.
 *
 * `matches` decide qué skills pueden atender la pregunta; cuando más de una
 * puede, gana la que más se parece a lo que se pregunta, medido con los mismos
 * términos que usa la recuperación de documentos. Es determinista, no gasta red
 * y evita que el orden de registro decida por accidente.
 */
export function scoreSkill(skill: Skill, question: string): number {
  const asked = new Set(tokenize(question));
  const declared = new Set(tokenize(`${skill.id} ${skill.label} ${skill.describes}`));
  let score = 0;
  for (const term of asked) {
    if (declared.has(term)) score += 1;
  }
  return score;
}

/**
 * Entre las skills que reconocen la pregunta, la de mayor puntuación. A igual
 * puntuación se queda la primera registrada, que es el desempate estable.
 */
export function chooseSkill(skills: readonly Skill[], question: string): Skill | null {
  let chosen: Skill | null = null;
  let best = -1;
  for (const skill of skills) {
    if (!skill.matches(question)) continue;
    const score = scoreSkill(skill, question);
    if (score > best) {
      chosen = skill;
      best = score;
    }
  }
  return chosen;
}
