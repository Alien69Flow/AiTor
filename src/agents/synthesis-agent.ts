import type { DelegationTask, KnowledgeBase, SubAgent, SubAgentResult } from "./types";

/**
 * El agente que compone: no busca, ordena lo que ya trajeron los demás.
 *
 * Su conocimiento es una vista de las citas de los pasos anteriores, así que no
 * puede inventar una fuente que ningún otro paso haya recuperado. Si no hay
 * citas devuelve vacío, y el pipeline lo dice en vez de rellenar el hueco.
 */
export const SYNTHESIS_SUBAGENT = "synthesizer";

/** El pasaje en una línea: la cita se lee sin perder el original. */
const flatten = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(" ");

export const synthesisSubAgent: SubAgent = {
  name: SYNTHESIS_SUBAGENT,
  specialties: ["sintesis", "respuesta-con-varias-fuentes", "cierre-del-pipeline"],
  handle(task: DelegationTask, knowledge: KnowledgeBase): SubAgentResult {
    const citations = knowledge.retrieve(task.question, task.limit);
    if (citations.length === 0) {
      return { subAgent: SYNTHESIS_SUBAGENT, answer: "", citations: [] };
    }

    const sources = [...new Set(citations.map((citation) => citation.source))];
    const body = citations
      .map(
        (citation) =>
          `- ${flatten(citation.text)} [fuente: ${citation.source}:${citation.startLine}-${citation.endLine}]`,
      )
      .join("\n");

    return {
      subAgent: SYNTHESIS_SUBAGENT,
      answer: `Síntesis de ${citations.length} pasaje(s) de ${sources.length} fichero(s):\n${body}`,
      citations,
    };
  },
};
