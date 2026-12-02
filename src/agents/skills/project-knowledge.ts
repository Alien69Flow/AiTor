import { RESEARCH_SUBAGENT } from "../subagents";
import type { Skill, SkillContext, SkillResult, SkillTask } from "../types";

/**
 * La primera skill real de la capa: responde sobre el propio proyecto y cita.
 *
 * El trabajo lo hace un sub-agente (`researcher`), no la skill: la skill decide
 * cuándo hay que consultar y compone la respuesta; el sub-agente recupera los
 * pasajes y devuelve el resultado. Así la delegación es observable en el rastro
 * del workflow en vez de una llamada escondida.
 */
export const PROJECT_KNOWLEDGE_SKILL_ID = "project-knowledge";

/** Preguntas que hablan del proyecto, no del mundo. */
const PROJECT_QUESTION =
  /\b(proyecto|repositorio|repo|c[oó]digo|documentaci[oó]n|readme|agents\.md|roadmap|workflow|ci|pgtap|supabase|skill|skills|despliegue|deploy)\b/i;

export const projectKnowledgeSkill: Skill = {
  id: PROJECT_KNOWLEDGE_SKILL_ID,
  label: "Conocimiento del proyecto",
  describes: "recupera documentación real de AI Tor y responde citando fichero y líneas",
  matches(question: string): boolean {
    return PROJECT_QUESTION.test(question);
  },
  run(task: SkillTask, context: SkillContext): SkillResult {
    const result = context.delegate(RESEARCH_SUBAGENT, {
      skillId: PROJECT_KNOWLEDGE_SKILL_ID,
      question: task.question,
      limit: task.limit ?? 3,
    });

    // Sin recuperación no hay respuesta: es preferible decirlo a inventarla.
    if (result.citations.length === 0) {
      return {
        answer: `No he encontrado nada en la documentación del proyecto que responda a «${task.question}».`,
        citations: [],
      };
    }

    return {
      answer: `Según la documentación del proyecto:\n${result.answer}`,
      citations: result.citations,
    };
  },
};
