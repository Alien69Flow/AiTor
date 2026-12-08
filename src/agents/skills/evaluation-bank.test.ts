import { describe, expect, it } from "vitest";
import { createProjectSkillRegistry, createProjectSubAgents } from "../index";
import { createKnowledgeBase } from "../knowledge";
import { runAgentWorkflow } from "../orchestrator";
import { readRepositoryFile } from "../project-docs";
import type { KnowledgeBase } from "../types";
import { EVALUATION_BANK_DOCUMENT, EVALUATION_BANK_SKILL_ID } from "./evaluation-bank";

const emptyKnowledge: KnowledgeBase = { documents: [], retrieve: () => [] };

const BANK_QUESTION = "¿Qué aserciones del banco son guardián y cuáles esperan al juez?";

const ask = (knowledge: KnowledgeBase) =>
  runAgentWorkflow({
    question: BANK_QUESTION,
    registry: createProjectSkillRegistry(),
    subagents: createProjectSubAgents(),
    knowledge,
  });

describe("skill del banco de evaluación", () => {
  it("cita el documento del banco con fichero y líneas", async () => {
    const result = await ask(
      createKnowledgeBase([
        {
          path: EVALUATION_BANK_DOCUMENT,
          text: readRepositoryFile(EVALUATION_BANK_DOCUMENT),
        },
      ]),
    );

    expect(result.skillId).toBe(EVALUATION_BANK_SKILL_ID);
    expect(result.citations.length).toBeGreaterThan(0);
    expect(result.answer).toContain("Según el banco de evaluación:");
    for (const citation of result.citations) {
      expect(citation.source).toBe(EVALUATION_BANK_DOCUMENT);
    }
    expect(result.answer).toContain(`[fuente: ${EVALUATION_BANK_DOCUMENT}:`);
  });

  it("no cita otro documento aunque comparta los términos", async () => {
    const noise =
      "El banco de evaluación y sus aserciones: guardián, juez y mutaciones. ".repeat(6);
    const result = await ask(createKnowledgeBase([{ path: "docs/otro.md", text: noise }]));

    expect(result.skillId).toBe(EVALUATION_BANK_SKILL_ID);
    expect(result.citations).toEqual([]);
    expect(result.answer).toContain(`No he encontrado nada en ${EVALUATION_BANK_DOCUMENT}`);
  });

  it("sin corpus lo dice en vez de inventar", async () => {
    const result = await ask(emptyKnowledge);

    expect(result.citations).toEqual([]);
    expect(result.answer).not.toContain("[fuente:");
  });
});
