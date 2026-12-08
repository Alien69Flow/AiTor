import { RESEARCH_SUBAGENT } from "../subagents";
import type { Skill, SkillContext, SkillResult, SkillTask } from "../types";

/**
 * Segunda skill del registro: no responde con pasajes, dice en qué ficheros hay
 * algo que responder.
 *
 * Delega en el mismo `researcher` que `project-knowledge` —la recuperación es
 * una sola— y cambia lo que se hace con el resultado: agrupar por fichero. Así
 * el registro tiene dos conductas distintas sin duplicar el motor de búsqueda.
 */
export const CORPUS_COVERAGE_SKILL_ID = "corpus-coverage";

/** Preguntas que piden cobertura, no una respuesta concreta. */
const COVERAGE_QUESTION =
  /\b(cobertura|en qu[eé] ficheros|en qu[eé] documentos|qu[eé] ficheros|qu[eé] documentos|d[oó]nde se habla|en qu[eé] archivos)\b/i;

export const corpusCoverageSkill: Skill = {
  id: CORPUS_COVERAGE_SKILL_ID,
  label: "Cobertura del corpus",
  describes: "dice en qué ficheros del corpus hay pasajes relevantes, agrupados por fichero",
  matches(question: string): boolean {
    return COVERAGE_QUESTION.test(question);
  },
  run(task: SkillTask, context: SkillContext): SkillResult {
    const delegated = context.delegate(RESEARCH_SUBAGENT, {
      skillId: CORPUS_COVERAGE_SKILL_ID,
      question: task.question,
      limit: task.limit ?? 5,
    });

    if (delegated.citations.length === 0) {
      return {
        answer: `No hay pasajes sobre «${task.question}» en el corpus.`,
        citations: [],
      };
    }

    const perSource = new Map<string, number>();
    for (const citation of delegated.citations) {
      perSource.set(citation.source, (perSource.get(citation.source) ?? 0) + 1);
    }

    const rows = [...perSource.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .map(([source, count]) => `- ${source}: ${count} pasaje(s)`);

    return {
      answer: `Cobertura del corpus:\n${rows.join("\n")}`,
      citations: delegated.citations,
    };
  },
};
