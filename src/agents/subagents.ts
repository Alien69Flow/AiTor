import type {
  Citation,
  DelegationTask,
  KnowledgeBase,
  SubAgent,
  SubAgentRegistry,
  SubAgentResult,
} from "./types";

export const RESEARCH_SUBAGENT = "researcher";

/** El pasaje en una línea: la cita se lee en el chat sin perder el original. */
const flatten = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(" ");

const formatPassage = (citation: Citation): string =>
  `${flatten(citation.text)} [fuente: ${citation.source}:${citation.startLine}-${citation.endLine}]`;

/**
 * Cuando la delegación pide un corpus acotado se recupera de más y se filtra:
 * el límite se aplica después, para no devolver menos pasajes de los pedidos
 * sólo porque el primero que salió fuera de otro fichero.
 */
const retrieve = (task: DelegationTask, knowledge: KnowledgeBase): Citation[] => {
  const allowed = task.sources;
  if (allowed === undefined) return knowledge.retrieve(task.question, task.limit);
  return knowledge
    .retrieve(task.question, Math.max(task.limit * 4, 12))
    .filter((citation) => allowed.includes(citation.source))
    .slice(0, task.limit);
};

/**
 * Sub-agente especializado en recuperar y citar documentación del proyecto.
 *
 * No redacta de memoria: devuelve los pasajes recuperados con su procedencia, y
 * si la recuperación no encuentra nada devuelve vacío para que la skill lo diga
 * en vez de inventar una respuesta.
 */
export const researchSubAgent: SubAgent = {
  name: RESEARCH_SUBAGENT,
  specialties: ["recuperacion", "documentacion-del-proyecto", "citas-verificables"],
  handle(task: DelegationTask, knowledge: KnowledgeBase): SubAgentResult {
    const citations = retrieve(task, knowledge);
    if (citations.length === 0) {
      return { subAgent: RESEARCH_SUBAGENT, answer: "", citations: [] };
    }
    return {
      subAgent: RESEARCH_SUBAGENT,
      answer: citations.map(formatPassage).join("\n"),
      citations,
    };
  },
};

export function createSubAgentRegistry(subAgents: readonly SubAgent[]): SubAgentRegistry {
  const byName = new Map(subAgents.map((agent) => [agent.name, agent] as const));
  return {
    get(name: string): SubAgent | undefined {
      return byName.get(name);
    },
    names(): string[] {
      return [...byName.keys()];
    },
  };
}

export const PROJECT_SUBAGENTS: SubAgent[] = [researchSubAgent];
