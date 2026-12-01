import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createProjectSkillRegistry, createProjectSubAgents } from "./index";
import { createKnowledgeBase } from "./knowledge";
import { runAgentWorkflow } from "./orchestrator";
import { createSkillRegistry } from "./registry";
import { PROJECT_KNOWLEDGE_SKILL_ID } from "./skills/project-knowledge";
import { createSubAgentRegistry, RESEARCH_SUBAGENT, researchSubAgent } from "./subagents";
import type { DelegationTask, KnowledgeBase, Skill, SubAgent } from "./types";

const flatten = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(" ");

const emptyKnowledge: KnowledgeBase = { documents: [], retrieve: () => [] };

const repositoryText = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");

describe("agent workflow", () => {
  it("despacha la skill registrada desde el orquestador", async () => {
    const seen: string[] = [];
    const stub: Skill = {
      id: "stub",
      label: "Stub",
      describes: "skill de prueba",
      matches: (question) => question.startsWith("stub"),
      run: (task) => {
        seen.push(task.question);
        return { answer: "hecho", citations: [] };
      },
    };
    const registry = createSkillRegistry([stub]);
    expect(registry.list().map((skill) => skill.id)).toEqual(["stub"]);

    const result = await runAgentWorkflow({
      question: "stub: dime algo",
      registry,
      subagents: createSubAgentRegistry([]),
      knowledge: emptyKnowledge,
    });

    expect(result.skillId).toBe("stub");
    expect(seen).toEqual(["stub: dime algo"]);
    expect(result.steps[0]).toEqual({ step: "route", detail: "stub" });
    expect(result.answer).toBe("hecho");
  });

  it("delega en el sub-agente y devuelve su resultado al orquestador", async () => {
    const received: DelegationTask[] = [];
    const specialist: SubAgent = {
      name: "specialist",
      specialties: ["pruebas"],
      handle: (task) => {
        received.push(task);
        return { subAgent: "specialist", answer: "respuesta del especialista", citations: [] };
      },
    };
    const delegating: Skill = {
      id: "delegating",
      label: "Delegating",
      describes: "skill que delega",
      matches: (question) => question.includes("delega"),
      run: (task, context) => {
        const delegated = context.delegate("specialist", {
          skillId: "delegating",
          question: task.question,
          limit: 2,
        });
        return { answer: delegated.answer, citations: delegated.citations };
      },
    };

    const result = await runAgentWorkflow({
      question: "delega esto",
      registry: createSkillRegistry([delegating]),
      subagents: createSubAgentRegistry([specialist]),
      knowledge: emptyKnowledge,
    });

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual({ skillId: "delegating", question: "delega esto", limit: 2 });
    expect(result.answer).toBe("respuesta del especialista");
    expect(result.delegation).toEqual({
      subAgent: "specialist",
      task: { skillId: "delegating", question: "delega esto", limit: 2 },
    });
    expect(result.steps.map((step) => step.step)).toEqual(["route", "delegate", "compose"]);
  });

  it("ancla la respuesta al documento recuperado, con fichero y líneas", async () => {
    const path = ".github/workflows/pgtap.yml";
    const result = await runAgentWorkflow({
      question: "¿Qué comprueba el workflow de pgTAP?",
      registry: createProjectSkillRegistry(),
      subagents: createProjectSubAgents(),
      knowledge: createKnowledgeBase([{ path, text: repositoryText(path) }]),
    });

    expect(result.skillId).toBe(PROJECT_KNOWLEDGE_SKILL_ID);
    expect(result.citations.length).toBeGreaterThan(0);
    expect(result.delegation?.subAgent).toBe(RESEARCH_SUBAGENT);
    expect(result.answer).toContain("Según la documentación del proyecto");

    const markers = [...result.answer.matchAll(/\[fuente: ([^:]+):(\d+)-(\d+)\]/g)];
    expect(markers.length).toBe(result.citations.length);

    const lines = repositoryText(result.citations[0].source).split("\n");
    for (const citation of result.citations) {
      const realExcerpt = lines.slice(citation.startLine - 1, citation.endLine).join("\n").trim();
      // La cita no es texto libre: son esas líneas exactas del fichero.
      expect(flatten(realExcerpt)).toBe(flatten(citation.text));
      // Y la respuesta contiene el pasaje citado, no una paráfrasis.
      expect(result.answer).toContain(flatten(citation.text));
      expect(result.answer).toContain(
        `[fuente: ${citation.source}:${citation.startLine}-${citation.endLine}]`,
      );
    }
  });

  it("dice que no encuentra en vez de inventar cuando no hay documento", async () => {
    const result = await runAgentWorkflow({
      question: "¿Qué dice el proyecto sobre el CI?",
      registry: createProjectSkillRegistry(),
      subagents: createProjectSubAgents(),
      knowledge: emptyKnowledge,
    });

    expect(result.skillId).toBe(PROJECT_KNOWLEDGE_SKILL_ID);
    expect(result.citations).toEqual([]);
    expect(result.answer).toContain("No he encontrado nada");
    expect(result.answer).not.toContain("[fuente:");
  });

  it("el sub-agente devuelve vacío si la recuperación no da pasajes", () => {
    const result = researchSubAgent.handle(
      { skillId: PROJECT_KNOWLEDGE_SKILL_ID, question: "nada que ver", limit: 3 },
      emptyKnowledge,
    );
    expect(result.citations).toEqual([]);
    expect(result.answer).toBe("");
  });
});
