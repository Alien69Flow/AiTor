import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CHUNK_LINES, chunkDocument, createKnowledgeBase, tokenize } from "./knowledge";
import type { ProjectDocument } from "./types";

const synthetic = (lines: number): ProjectDocument => ({
  path: "docs/fixture.md",
  text: Array.from({ length: lines }, (_, index) => `linea ${index + 1} del documento`).join("\n"),
});

const readRepositoryFile = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");

describe("knowledge base", () => {
  it("trocea por líneas y la cita apunta al rango exacto", () => {
    const document = synthetic(30);
    const passages = chunkDocument(document);
    expect(passages[0]).toMatchObject({
      source: "docs/fixture.md",
      startLine: 1,
      endLine: CHUNK_LINES,
    });

    const lines = document.text.split("\n");
    for (const passage of passages) {
      const expected = lines.slice(passage.startLine - 1, passage.endLine).join("\n").trim();
      expect(passage.text).toBe(expected);
    }
  });

  it("recupera el documento que habla del término y no los demás", () => {
    const knowledge = createKnowledgeBase([
      { path: "a.md", text: "El despliegue usa Vercel y un token." },
      { path: "b.md", text: "La liga de naves se juega los domingos." },
    ]);
    const citations = knowledge.retrieve("¿cómo es el despliegue?", 2);
    expect(citations.length).toBeGreaterThan(0);
    expect(citations[0].source).toBe("a.md");
  });

  it("no inventa citas cuando la pregunta no comparte ni un término", () => {
    const knowledge = createKnowledgeBase([{ path: "a.md", text: "El despliegue usa Vercel." }]);
    expect(knowledge.retrieve("¿quién ganó el mundial de ajedrez?", 3)).toEqual([]);
    expect(knowledge.retrieve("", 3)).toEqual([]);
  });

  it("la procedencia sale de un fichero real del repositorio", () => {
    const path = ".github/workflows/pgtap.yml";
    const file = readRepositoryFile(path);
    const knowledge = createKnowledgeBase([{ path, text: file }]);
    const citations = knowledge.retrieve("pgtap suites plan", 1);

    expect(citations).toHaveLength(1);
    const lines = file.split("\n");
    const cited = lines.slice(citations[0].startLine - 1, citations[0].endLine).join("\n").trim();
    expect(cited).toBe(citations[0].text);
  });

  it("tokeniza sin acentos ni palabras vacías", () => {
    expect(tokenize("¿Qué comprueba el workflow de pgTAP?")).toEqual([
      "comprueba",
      "workflow",
      "pgtap",
    ]);
  });
});
