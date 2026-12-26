import type {
  DelegationRecord,
  DelegationTask,
  KnowledgeBase,
  SkillRegistry,
  SubAgentRegistry,
  WorkflowResult,
  WorkflowStep,
} from "./types";

export interface WorkflowInput {
  question: string;
  registry: SkillRegistry;
  subagents: SubAgentRegistry;
  knowledge: KnowledgeBase;
  /** Pasajes por delegación. Tres es lo que cabe en una respuesta legible. */
  limit?: (number) | undefined;
}

/**
 * El punto de orquestación: entra una pregunta, se elige skill, la skill delega
 * en un sub-agente y el resultado vuelve aquí, que lo devuelve junto al rastro
 * de los pasos. El rastro no es decoración: es lo que permite afirmar en un
 * test que la delegación ocurrió y a quién se le pasó la tarea.
 */
export async function runAgentWorkflow(input: WorkflowInput): Promise<WorkflowResult> {
  const steps: WorkflowStep[] = [];
  const state: { delegation: DelegationRecord | null } = { delegation: null };

  const skill = input.registry.resolve(input.question);
  if (skill === null) {
    steps.push({ step: "route", detail: "ninguna skill reconoce la pregunta" });
    return { skillId: "", answer: "", citations: [], steps, delegation: null };
  }
  steps.push({ step: "route", detail: skill.id });

  const context = {
    delegate(subAgent: string, task: DelegationTask) {
      const agent = input.subagents.get(subAgent);
      if (agent === undefined) throw new Error(`sub-agente desconocido: ${subAgent}`);
      steps.push({ step: "delegate", detail: `${subAgent} recibe «${task.question}»` });
      state.delegation = { subAgent, task };
      return agent.handle(task, input.knowledge);
    },
  };

  const result = await Promise.resolve(
    skill.run({ question: input.question, limit: input.limit }, context),
  );

  steps.push({ step: "compose", detail: `${result.citations.length} cita(s)` });

  return {
    skillId: skill.id,
    answer: result.answer,
    citations: result.citations,
    steps,
    delegation: state.delegation,
  };
}
