import { createKnowledgeBase } from "./knowledge";
import { runAgentWorkflow } from "./orchestrator";
import { loadProjectDocuments } from "./project-docs";
import { createSkillRegistry } from "./registry";
import { evaluationBankSkill } from "./skills/evaluation-bank";
import { projectKnowledgeSkill } from "./skills/project-knowledge";
import { createSubAgentRegistry, PROJECT_SUBAGENTS } from "./subagents";
import type { KnowledgeBase, SkillRegistry, SubAgentRegistry, WorkflowResult } from "./types";

/**
 * El corte ensamblado: registro con las skills dentro, sub-agentes y base de
 * conocimiento sobre los ficheros reales del repositorio.
 *
 * Cada pieza se construye fuera del orquestador para poder sustituirla en un
 * test; estas funciones son las que usa la invocación real.
 */

export function createProjectSkillRegistry(): SkillRegistry {
  const registry = createSkillRegistry();
  registry.register(projectKnowledgeSkill);
  registry.register(evaluationBankSkill);
  return registry;
}

export function createProjectSubAgents(): SubAgentRegistry {
  return createSubAgentRegistry(PROJECT_SUBAGENTS);
}

export function createProjectKnowledge(): KnowledgeBase {
  return createKnowledgeBase(loadProjectDocuments());
}

/** Atajo: una pregunta, el corte entero. */
export async function askProject(question: string): Promise<WorkflowResult> {
  return runAgentWorkflow({
    question,
    registry: createProjectSkillRegistry(),
    subagents: createProjectSubAgents(),
    knowledge: createProjectKnowledge(),
  });
}
