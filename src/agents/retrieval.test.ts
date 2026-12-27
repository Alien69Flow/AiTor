import { requirePresent } from "../lib/require-present";
import { describe, expect, it } from "vitest";
import { mergeCitations, overlaps, sortCitations, withinBudget } from "./retrieval";
import type { Citation } from "./types";

const cite = (source: string, startLine: number, endLine: number, score: number): Citation => ({
  source,
  startLine,
  endLine,
  text: `${source}:${startLine}-${endLine}`,
  score,
});

describe("fusión de citas", () => {
  it("reconoce el solape sólo dentro del mismo fichero", () => {
    expect(overlaps(cite("a.md", 1, 10, 1), cite("a.md", 5, 15, 1))).toBe(true);
    expect(overlaps(cite("a.md", 1, 10, 1), cite("a.md", 11, 20, 1))).toBe(false);
    expect(overlaps(cite("a.md", 1, 10, 1), cite("b.md", 1, 10, 1))).toBe(false);
  });

  it("funde el solape y se queda la puntuación más alta", () => {
    const merged = mergeCitations([
      cite("a.md", 1, 10, 1.5),
      cite("a.md", 3, 12, 4),
      cite("b.md", 1, 4, 2),
    ]);

    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ source: "a.md", startLine: 3, endLine: 12, score: 4 });
    expect(requirePresent(merged[1]).source).toBe("b.md");
  });

  it("ordena por puntuación y desempata por ruta y línea", () => {
    const sorted = sortCitations([
      cite("b.md", 1, 2, 1),
      cite("a.md", 9, 10, 1),
      cite("a.md", 1, 2, 5),
    ]);

    expect(sorted.map((citation) => `${citation.source}:${citation.startLine}`)).toEqual([
      "a.md:1",
      "a.md:9",
      "b.md:1",
    ]);
  });
});

describe("presupuesto de citas", () => {
  it("se salta la que no cabe en vez de cortar por la cola", () => {
    const kept = withinBudget([cite("a.md", 1, 2, 3), cite("larga.md", 1, 2, 2)], 12);

    expect(kept.map((citation) => citation.source)).toEqual(["a.md"]);
  });

  it("sin presupuesto no hay citas", () => {
    expect(withinBudget([cite("a.md", 1, 2, 1)], 0)).toEqual([]);
  });

  it("mantiene el orden recibido cuando todo cabe", () => {
    const kept = withinBudget([cite("a.md", 1, 2, 1), cite("b.md", 1, 2, 1)], 30);

    expect(kept.map((citation) => citation.source)).toEqual(["a.md", "b.md"]);
  });
});
