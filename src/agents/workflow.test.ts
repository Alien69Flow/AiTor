import { describe, expect, it } from "vitest";
import { createKnowledgeBase } from "./knowledge";
import { createSkillRegistry } from "./registry";
import { CORPUS_COVERAGE_SKILL_ID, corpusCoverageSkill } from "./skills/corpus-coverage";
import { createSubAgentRegistry, RESEARCH_SUBAGENT, researchSubAgent } from "./subagents";
import { orderPipelineSteps, runPipeline } from "./workflow";
import type { Pipeline, PipelineStep } from "./workflow";
import type { Citation, DelegationTask, KnowledgeBase, SubAgent } from "./types";

const emptyKnowledge: KnowledgeBase = { documents: [], retrieve: () => [] };

const cite = (source: string, score: number): Citation => ({
  source,
  startLine: 1,
  endLine: 2,
  text: `pasaje de ${source}`,
  score,
});

/** Sub-agente mínimo: apunta lo que le piden y devuelve citas fijas. */
const recordingAgent = (name: string, citations: Citation[] = [], seen: string[] = []): SubAgent => ({
  name,
  specialties: ["prueba"],
  handle(task: DelegationTask) {
    seen.push(task.question);
    return { subAgent: name, answer: `${name} respondió a ${task.question}`, citations };
  },
});

describe("motor de pipelines", () => {
  it("ordena las dependencias antes que sus consumidores", () => {
    const steps: PipelineStep[] = [
      { id: "brief", target: { agent: "composer" }, needs: ["a", "b"] },
      { id: "b", target: { agent: "worker" } },
      { id: "a", target: { agent: "worker" } },
    ];

    expect(orderPipelineSteps(steps).map((step) => step.id)).toEqual(["a", "b", "brief"]);
  });

  it("se niega a ejecutar un ciclo", () => {
    const steps: PipelineStep[] = [
      { id: "a", target: { agent: "worker" }, needs: ["b"] },
      { id: "b", target: { agent: "worker" }, needs: ["a"] },
    ];

    expect(() => orderPipelineSteps(steps)).toThrow(/ciclo/);
  });

  it("se niega a ejecutar una dependencia que no existe", () => {
    expect(() =>
      orderPipelineSteps([{ id: "a", target: { agent: "worker" }, needs: ["fantasma"] }]),
    ).toThrow(/no existe/);
  });

  it("compone la respuesta con las citas de los pasos previos", async () => {
    const first = recordingAgent("first", [cite("a.md", 2)]);
    const second = recordingAgent("second", [cite("b.md", 1)]);
    let composed: Citation[] = [];
    const composer: SubAgent = {
      name: "composer",
      specialties: ["sintesis"],
      handle(task, knowledge) {
        composed = knowledge.retrieve(task.question, 10);
        return {
          subAgent: "composer",
          answer: `compuesto con ${composed.length} cita(s)`,
          citations: composed,
        };
      },
    };

    const pipeline: Pipeline = {
      id: "fan-in",
      steps: [
        { id: "uno", target: { agent: "first" } },
        { id: "dos", target: { agent: "second" } },
        { id: "cierre", target: { agent: "composer" }, needs: ["uno", "dos"] },
      ],
      output: "cierre",
    };

    const run = await runPipeline({
      pipeline,
      question: "¿qué pasa?",
      skills: createSkillRegistry([]),
      subagents: createSubAgentRegistry([first, second, composer]),
      knowledge: emptyKnowledge,
    });

    expect(composed.map((citation) => citation.source)).toEqual(["a.md", "b.md"]);
    expect(run.answer).toBe("compuesto con 2 cita(s)");
    expect(run.steps.map((step) => step.id)).toEqual(["uno", "dos", "cierre"]);
    expect(run.delegations.map((record) => record.subAgent)).toEqual([
      "first",
      "second",
      "composer",
    ]);
    expect(run.citations.map((citation) => citation.source)).toEqual(["a.md", "b.md"]);
  });

  it("limita la recuperación de un paso a su ámbito", async () => {
    const knowledge = createKnowledgeBase([
      { path: "docs/guia.md", text: "La suite de evaluacion corre en el CI del proyecto." },
      {
        path: ".github/workflows/ci.yml",
        text: "name: CI\non: push\n# la suite de evaluacion corre en el CI\nrun: npm test",
      },
    ]);

    const run = await runPipeline({
      pipeline: {
        id: "scoped",
        steps: [
          {
            id: "solo-workflows",
            target: { agent: RESEARCH_SUBAGENT },
            scope: [".github/workflows/"],
            limit: 3,
          },
        ],
        output: "solo-workflows",
      },
      question: "suite de evaluacion en el CI",
      skills: createSkillRegistry([]),
      subagents: createSubAgentRegistry([researchSubAgent]),
      knowledge,
    });

    expect(run.citations.length).toBeGreaterThan(0);
    for (const citation of run.citations) {
      expect(citation.source.startsWith(".github/workflows/")).toBe(true);
    }
  });

  it("despacha una skill del registro y anota en quién delegó", async () => {
    const knowledge = createKnowledgeBase([
      { path: "docs/a.md", text: "la cobertura del corpus se mide por fichero" },
    ]);

    const run = await runPipeline({
      pipeline: {
        id: "skill",
        steps: [{ id: "cobertura", target: { skill: CORPUS_COVERAGE_SKILL_ID } }],
        output: "cobertura",
      },
      question: "cobertura del corpus por fichero",
      skills: createSkillRegistry([corpusCoverageSkill]),
      subagents: createSubAgentRegistry([researchSubAgent]),
      knowledge,
    });

    expect(run.answer).toContain("Cobertura del corpus");
    expect(run.answer).toContain("docs/a.md");
    expect(run.delegations.map((record) => record.subAgent)).toEqual([RESEARCH_SUBAGENT]);
  });

  it("dos ejecuciones iguales dan el mismo rastro", async () => {
    const knowledge = createKnowledgeBase([{ path: "a.md", text: "alfa beta gamma" }]);
    const pipeline: Pipeline = {
      id: "estable",
      steps: [{ id: "uno", target: { agent: RESEARCH_SUBAGENT } }],
      output: "uno",
    };
    const input = {
      pipeline,
      question: "alfa beta",
      skills: createSkillRegistry([]),
      subagents: createSubAgentRegistry([researchSubAgent]),
      knowledge,
    };

    const first = await runPipeline(input);
    const second = await runPipeline(input);

    expect(second.steps).toEqual(first.steps);
    expect(second.answer).toBe(first.answer);
  });

  it("falla si el paso apunta a un sub-agente que no existe", async () => {
    await expect(
      runPipeline({
        pipeline: { id: "x", steps: [{ id: "u", target: { agent: "nadie" } }], output: "u" },
        question: "q",
        skills: createSkillRegistry([]),
        subagents: createSubAgentRegistry([]),
        knowledge: emptyKnowledge,
      }),
    ).rejects.toThrow(/sub-agente desconocido/);
  });

  it("falla si la salida del pipeline no es un paso", async () => {
    await expect(
      runPipeline({
        pipeline: { id: "y", steps: [{ id: "u", target: { agent: "worker" } }], output: "otro" },
        question: "q",
        skills: createSkillRegistry([]),
        subagents: createSubAgentRegistry([recordingAgent("worker")]),
        knowledge: emptyKnowledge,
      }),
    ).rejects.toThrow(/no existe/);
  });
});
