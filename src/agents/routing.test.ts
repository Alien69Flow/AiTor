import { describe, expect, it } from "vitest";
import { chooseSkill, scoreSkill } from "./routing";
import type { Skill } from "./types";

const stub = (
  id: string,
  describes: string,
  matches: (question: string) => boolean,
): Skill => ({
  id,
  label: id,
  describes,
  matches,
  run: () => ({ answer: id, citations: [] }),
});

describe("enrutado por recuperación", () => {
  it("entre dos skills que reconocen la pregunta gana la que declara lo preguntado", () => {
    const bank = stub(
      "evaluation-bank",
      "banco de evaluación, aserciones, guardián y mutaciones",
      (question) => question.includes("banco"),
    );
    const project = stub(
      "project-knowledge",
      "documentación del proyecto y despliegue",
      (question) => question.includes("banco"),
    );
    const question = "¿qué aserciones del banco son guardián?";

    expect(chooseSkill([project, bank], question)?.id).toBe("evaluation-bank");
    expect(chooseSkill([bank, project], question)?.id).toBe("evaluation-bank");
  });

  it("no elige ninguna cuando ninguna reconoce la pregunta", () => {
    const bank = stub("evaluation-bank", "banco de evaluación", () => false);
    expect(chooseSkill([bank], "¿quién ganó el mundial?")).toBeNull();
  });

  it("a igual puntuación respeta el orden de registro", () => {
    const first = stub("primera", "banco", (question) => question.includes("banco"));
    const second = stub("segunda", "banco", (question) => question.includes("banco"));

    expect(chooseSkill([first, second], "banco")?.id).toBe("primera");
    expect(scoreSkill(first, "banco")).toBeGreaterThan(0);
  });
});
