import { RESEARCH_SUBAGENT } from "../subagents";
import type { Skill, SkillContext, SkillResult, SkillTask } from "../types";

/**
 * La segunda skill: responde sobre el banco de evaluación de #234 y cita su
 * documento, no la documentación entera del repositorio.
 *
 * La skill no redacta: delega en `researcher` con el corpus acotado a
 * `docs/banco-evaluacion.md`. Si otro fichero comparte los términos, no puede
 * colarse como fuente, que es lo que hace la cita comprobable.
 */
export const EVALUATION_BANK_SKILL_ID = "evaluation-bank";

export const EVALUATION_BANK_DOCUMENT = "docs/banco-evaluacion.md";

/** Preguntas que hablan del banco y de lo que mide, no del proyecto entero. */
const BANK_QUESTION =
  /\b(banco|evaluaci[oó]n|mutaci[oó]n|mutaciones|aserciones?|guardi[aá]n|guardianes|juez|suite)\b/i;

export const evaluationBankSkill: Skill = {
  id: EVALUATION_BANK_SKILL_ID,
  label: "Banco de evaluación",
  describes:
    "responde qué mide el banco, qué aserciones son guardián y cuáles esperan al juez",
  matches(question: string): boolean {
    return BANK_QUESTION.test(question);
  },
  run(task: SkillTask, context: SkillContext): SkillResult {
    const limit = task.limit ?? 3;
    const result = context.delegate(RESEARCH_SUBAGENT, {
      skillId: EVALUATION_BANK_SKILL_ID,
      question: task.question,
      limit,
      sources: [EVALUATION_BANK_DOCUMENT],
    });

    // Sin pasaje del banco no hay respuesta: se dice, no se inventa.
    if (result.citations.length === 0) {
      return {
        answer: `No he encontrado nada en ${EVALUATION_BANK_DOCUMENT} que responda a «${task.question}».`,
        citations: [],
      };
    }

    return {
      answer: `Según el banco de evaluación:\n${result.answer}`,
      citations: result.citations,
    };
  },
};
