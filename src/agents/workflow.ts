import { createSkillRegistry } from "./registry";
import { mergeCitations, withinBudget } from "./retrieval";
import { scopeKnowledge } from "./scope";
import { corpusCoverageSkill } from "./skills/corpus-coverage";
import { projectKnowledgeSkill } from "./skills/project-knowledge";
import { createSubAgentRegistry, RESEARCH_SUBAGENT, researchSubAgent } from "./subagents";
import { SYNTHESIS_SUBAGENT, synthesisSubAgent } from "./synthesis-agent";
import type {
  Citation,
  DelegationRecord,
  DelegationTask,
  KnowledgeBase,
  SkillRegistry,
  SubAgentRegistry,
} from "./types";

/**
 * Motor de workflows de la capa de agentes.
 *
 * El orquestador de `orchestrator.ts` resuelve un caso: elegir skill, delegar
 * una vez y componer. Lo que falta —y es lo que hay aquí— es el encadenado:
 * pasos con dependencias, cada uno con su ámbito de corpus, reparto del trabajo
 * entre varios sub-agentes y un cierre que compone con las citas de todos.
 *
 * El grafo se ejecuta en orden topológico —las dependencias primero, y a
 * igualdad, el orden en que se declararon— y el rastro se devuelve entero: un
 * test puede afirmar quién hizo qué sin adivinar por el texto de la respuesta.
 */

export type StepTarget = { skill: string } | { agent: string };

export interface PipelineStep {
  id: string;
  /** Skill o sub-agente que ejecuta el paso. */
  target: StepTarget;
  /** Pasos cuyos resultados alimentan a éste. */
  needs?: (readonly string[]) | undefined;
  /** De dónde saca el conocimiento: el corpus o las citas de los pasos previos. */
  source?: ("corpus" | "upstream") | undefined;
  /** Prefijos de ruta que limitan el corpus de este paso. */
  scope?: (readonly string[]) | undefined;
  /** Pregunta propia del paso; por defecto, la del pipeline. */
  question?: (string) | undefined;
  limit?: (number) | undefined;
  /** Tope de caracteres citados por este paso. */
  maxChars?: (number) | undefined;
}

export interface Pipeline {
  id: string;
  steps: readonly PipelineStep[];
  /** Paso que produce la respuesta final. */
  output: string;
}

export interface PipelineStepReport {
  id: string;
  target: string;
  answer: string;
  citations: Citation[];
}

export interface PipelineRun {
  pipelineId: string;
  answer: string;
  citations: Citation[];
  steps: PipelineStepReport[];
  delegations: DelegationRecord[];
}

export interface PipelineInput {
  pipeline: Pipeline;
  question: string;
  skills: SkillRegistry;
  subagents: SubAgentRegistry;
  knowledge: KnowledgeBase;
}

/** Nombre legible del destino de un paso, para el rastro. */
export function stepTargetName(target: StepTarget): string {
  return "agent" in target ? target.agent : target.skill;
}

/**
 * Orden topológico estable. Un paso que depende de otro que no existe, o un
 * ciclo, es un error de programación del pipeline: se lanza en vez de ejecutar
 * medio grafo y devolver un resultado incompleto que parezca bueno.
 */
export function orderPipelineSteps(steps: readonly PipelineStep[]): PipelineStep[] {
  const byId = new Map<string, PipelineStep>();
  for (const step of steps) {
    if (byId.has(step.id)) throw new Error(`paso duplicado: ${step.id}`);
    byId.set(step.id, step);
  }

  const ordered: PipelineStep[] = [];
  const visiting = new Set<string>();
  const done = new Set<string>();

  const visit = (step: PipelineStep, trail: readonly string[]): void => {
    if (done.has(step.id)) return;
    if (visiting.has(step.id)) {
      throw new Error(`ciclo entre pasos: ${[...trail, step.id].join(" → ")}`);
    }
    visiting.add(step.id);
    for (const dependency of step.needs ?? []) {
      const next = byId.get(dependency);
      if (next === undefined) {
        throw new Error(`el paso «${step.id}» depende de «${dependency}», que no existe`);
      }
      visit(next, [...trail, step.id]);
    }
    visiting.delete(step.id);
    done.add(step.id);
    ordered.push(step);
  };

  for (const step of steps) visit(step, []);
  return ordered;
}

/** Vista de conocimiento sobre citas ya recuperadas: no busca, entrega. */
function citationView(citations: readonly Citation[]): KnowledgeBase {
  const ordered = mergeCitations(citations);
  return {
    documents: [],
    retrieve(_question: string, limit = ordered.length): Citation[] {
      return ordered.slice(0, Math.max(0, limit));
    },
  };
}

export async function runPipeline(input: PipelineInput): Promise<PipelineRun> {
  const ordered = orderPipelineSteps(input.pipeline.steps);
  const reports = new Map<string, PipelineStepReport>();
  const delegations: DelegationRecord[] = [];

  for (const step of ordered) {
    const target = step.target;
    const base =
      step.scope === undefined ? input.knowledge : scopeKnowledge(input.knowledge, step.scope);
    const upstream = (step.needs ?? []).flatMap((needed) => {
      const report = reports.get(needed);
      if (report === undefined) {
        throw new Error(`el paso «${step.id}» depende de «${needed}», que no se ha ejecutado`);
      }
      return report.citations;
    });
    const usesUpstream =
      step.source === "upstream" || (step.source === undefined && (step.needs ?? []).length > 0);
    const knowledge = usesUpstream ? citationView(upstream) : base;
    const question = step.question ?? input.question;
    const limit = step.limit ?? 3;
    const task: DelegationTask = { skillId: input.pipeline.id, question, limit };

    let answer = "";
    let citations: Citation[] = [];

    if ("skill" in target) {
      const skill = input.skills.list().find((candidate) => candidate.id === target.skill);
      if (skill === undefined) throw new Error(`skill desconocida: ${target.skill}`);

      const context = {
        delegate(subAgent: string, delegated: DelegationTask) {
          const agent = input.subagents.get(subAgent);
          if (agent === undefined) throw new Error(`sub-agente desconocido: ${subAgent}`);
          delegations.push({ subAgent, task: delegated });
          return agent.handle(delegated, knowledge);
        },
      };
      const result = await Promise.resolve(skill.run({ question, limit }, context));
      answer = result.answer;
      citations =
        step.maxChars === undefined
          ? result.citations
          : withinBudget(result.citations, step.maxChars);
    } else {
      const agent = input.subagents.get(target.agent);
      if (agent === undefined) throw new Error(`sub-agente desconocido: ${target.agent}`);
      delegations.push({ subAgent: agent.name, task });
      const result = agent.handle(task, knowledge);
      answer = result.answer;
      citations =
        step.maxChars === undefined
          ? result.citations
          : withinBudget(result.citations, step.maxChars);
    }

    reports.set(step.id, { id: step.id, target: stepTargetName(target), answer, citations });
  }

  const output = reports.get(input.pipeline.output);
  if (output === undefined) {
    throw new Error(`el paso de salida «${input.pipeline.output}» no existe`);
  }

  return {
    pipelineId: input.pipeline.id,
    answer: output.answer,
    citations: mergeCitations(output.citations),
    steps: [...reports.values()],
    delegations,
  };
}

/**
 * El pipeline con el que arranca la capa: dos ámbitos del corpus en paralelo y
 * un cierre que compone. La prosa del proyecto y sus workflows son evidencias
 * distintas; mezclarlas en una sola recuperación hace que una pregunta sobre el
 * CI se responda con el README.
 */
export const PROJECT_BRIEF_PIPELINE: Pipeline = {
  id: "project-brief",
  steps: [
    {
      id: "documentation",
      target: { agent: RESEARCH_SUBAGENT },
      scope: ["AGENTS.md", "README.md", "ROADMAP.md", "Skill.md", "AUTOMATIONS.md"],
      limit: 3,
    },
    {
      id: "workflows",
      target: { agent: RESEARCH_SUBAGENT },
      scope: [".github/workflows/"],
      limit: 3,
    },
    {
      id: "brief",
      target: { agent: SYNTHESIS_SUBAGENT },
      needs: ["documentation", "workflows"],
      source: "upstream",
      limit: 5,
    },
  ],
  output: "brief",
};

/** Registro con las dos skills: la que responde citando y la que mide cobertura. */
export function createExpandedSkillRegistry(): SkillRegistry {
  return createSkillRegistry([projectKnowledgeSkill, corpusCoverageSkill]);
}

/** Los sub-agentes del pipeline: el que recupera y el que compone. */
export function createExpandedSubAgents(): SubAgentRegistry {
  return createSubAgentRegistry([researchSubAgent, synthesisSubAgent]);
}

/** Atajo: pregunta y corpus, brief compuesto con citas de los dos ámbitos. */
export async function askProjectBrief(
  question: string,
  knowledge: KnowledgeBase,
): Promise<PipelineRun> {
  return runPipeline({
    pipeline: PROJECT_BRIEF_PIPELINE,
    question,
    skills: createExpandedSkillRegistry(),
    subagents: createExpandedSubAgents(),
    knowledge,
  });
}
