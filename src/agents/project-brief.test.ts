import { requirePresent } from "../lib/require-present";
import { describe, expect, it } from "vitest";
import { createKnowledgeBase } from "./knowledge";
import { loadProjectDocuments, readRepositoryFile } from "./project-docs";
import { askProjectBrief } from "./workflow";

const flatten = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(" ");

describe("pipeline project-brief sobre el corpus real", () => {
  it("reparte el trabajo en dos ámbitos y compone un brief con citas verificables", async () => {
    const knowledge = createKnowledgeBase(loadProjectDocuments());
    const run = await askProjectBrief("¿Qué comprueba el workflow de pgTAP en el CI?", knowledge);

    expect(run.pipelineId).toBe("project-brief");
    expect(run.steps.map((step) => step.id)).toEqual(["documentation", "workflows", "brief"]);
    expect(run.delegations.map((record) => record.subAgent)).toEqual([
      "researcher",
      "researcher",
      "synthesizer",
    ]);
    expect(run.answer).toContain("Síntesis de");
    expect(run.citations.length).toBeGreaterThan(0);

    // El paso de workflows sólo cita workflows: el ámbito se respetó.
    expect(requirePresent(run.steps[1]).citations.length).toBeGreaterThan(0);
    for (const citation of requirePresent(run.steps[1]).citations) {
      expect(citation.source.startsWith(".github/workflows/")).toBe(true);
    }

    // Y toda cita del brief cae dentro de un fichero real, con su rango exacto.
    for (const citation of run.citations) {
      const lines = readRepositoryFile(citation.source).split("\n");
      expect(citation.startLine).toBeGreaterThanOrEqual(1);
      expect(citation.endLine).toBeGreaterThanOrEqual(citation.startLine);
      expect(citation.endLine).toBeLessThanOrEqual(lines.length);

      const excerpt = lines.slice(citation.startLine - 1, citation.endLine).join("\n").trim();
      expect(flatten(excerpt)).toBe(flatten(citation.text));
    }
  });

  it("con el corpus vacío el pipeline no inventa nada", async () => {
    const run = await askProjectBrief("¿Qué comprueba el workflow de pgTAP?", createKnowledgeBase([]));

    expect(run.answer).toBe("");
    expect(run.citations).toEqual([]);
    expect(run.steps.map((step) => step.answer)).toEqual(["", "", ""]);
  });
});
