import { describe, expect, it } from "vitest";
import { approve, compare, gate, revert, summarize } from "./self-improvement";
import type { Budget, CaseOutcome, EvalReport } from "./self-improvement";

const outcome = (
  caseId: string,
  passed: boolean,
  tokens = 100,
  costMicros = 10,
): CaseOutcome => ({ caseId, passed, tokens, costMicros });

const report = (version: string, outcomes: CaseOutcome[]): EvalReport => ({ version, outcomes });

const budget = (over: Partial<Budget> = {}): Budget => ({
  maxTokensPerRun: 10_000,
  maxCostMicrosPerRun: 1_000,
  maxCostMicrosPerDay: 10_000,
  spentMicrosToday: 0,
  ...over,
});

describe("puerta de automejora", () => {
  it("suma lo que costo la pasada, caso a caso", () => {
    const usage = summarize(
      report("v1", [outcome("a", true, 120, 30), outcome("b", false, 80, 20)]),
    );
    expect(usage).toEqual({ cases: 2, passed: 1, failed: 1, tokens: 200, costMicros: 50 });
  });

  it("un caso repetido es un fallo de medicion, no un dato", () => {
    expect(() => summarize(report("v2", [outcome("a", true), outcome("a", false)]))).toThrow(
      /caso repetido/,
    );
  });

  it("dice que caso gana, cual rompe, cual no se midio y cual es nuevo", () => {
    const comparison = compare(
      report("v1", [outcome("a", true), outcome("b", false), outcome("c", true)]),
      report("v2", [outcome("a", true), outcome("b", true), outcome("d", true)]),
    );
    expect(comparison.gained).toEqual(["b"]);
    expect(comparison.unchanged).toEqual(["a"]);
    expect(comparison.missing).toEqual(["c"]);
    expect(comparison.extra).toEqual(["d"]);
    expect(comparison.regressed).toEqual([]);
  });

  it("no deja competir una version que no midio lo que la campeona pasaba", () => {
    const decision = gate(
      report("v1", [outcome("a", true), outcome("b", true)]),
      report("v2", [outcome("a", true)]),
      budget(),
    );
    expect(decision.outcome).toBe("rejected");
    expect(decision.reasons.join(" ")).toContain("sin medir no es mejorar");
    expect(decision.comparison.missing).toEqual(["b"]);
  });

  it("rechaza la version que gana casos y rompe uno que ya funcionaba", () => {
    const decision = gate(
      report("v1", [outcome("a", true, 100, 20), outcome("b", false, 100, 20)]),
      report("v2", [outcome("a", false, 100, 20), outcome("b", true, 100, 20)]),
      budget(),
    );
    expect(decision.outcome).toBe("rejected");
    expect(decision.comparison.gained).toEqual(["b"]);
    expect(decision.comparison.regressed).toEqual(["a"]);
    expect(decision.reasons.join(" ")).toContain("rompe lo que ya funcionaba: a");
  });

  it("rechaza aunque mejore si la pasada no cabe en el techo de tokens", () => {
    const decision = gate(
      report("v1", [outcome("a", false, 100, 10)]),
      report("v2", [outcome("a", true, 9_000, 10)]),
      budget({ maxTokensPerRun: 8_000 }),
    );
    expect(decision.outcome).toBe("rejected");
    expect(decision.reasons.join(" ")).toContain("por encima del techo 8000");
  });

  it("rechaza cuando el dia ya no tiene presupuesto para el intento", () => {
    const decision = gate(
      report("v1", [outcome("a", false, 100, 10)]),
      report("v2", [outcome("a", true, 100, 500)]),
      budget({ maxCostMicrosPerDay: 400 }),
    );
    expect(decision.outcome).toBe("rejected");
    expect(decision.reasons.join(" ")).toContain("el dia lleva 500 micro");
  });

  it("una version no compite consigo misma", () => {
    const decision = gate(
      report("v1", [outcome("a", true)]),
      report("v1", [outcome("a", true)]),
      budget(),
    );
    expect(decision.outcome).toBe("rejected");
  });

  it("no pasa nada cuando no hay nada que mejore", () => {
    const decision = gate(
      report("v1", [outcome("a", true, 100, 40)]),
      report("v2", [outcome("a", true, 100, 40)]),
      budget(),
    );
    expect(decision.outcome).toBe("rejected");
    expect(decision.reasons.join(" ")).toContain("no mejora nada");
  });

  it("una mejora medida no se despliega sola: queda en la puerta humana", () => {
    const decision = gate(
      report("v1", [outcome("a", false)]),
      report("v2", [outcome("a", true)]),
      budget(),
    );
    expect(decision.outcome).toBe("waiting_approval");
    expect(decision.reasons.join(" ")).toContain("pasa a la puerta humana");
    expect(decision.championVersion).toBe("v1");
    expect(decision.challengerVersion).toBe("v2");
  });

  it("misma calidad con menos gasto tambien pasa, y lo dice", () => {
    const decision = gate(
      report("v1", [outcome("a", true, 100, 40)]),
      report("v2", [outcome("a", true, 100, 25)]),
      budget(),
    );
    expect(decision.outcome).toBe("waiting_approval");
    expect(decision.reasons.join(" ")).toContain("15 micro menos");
  });

  it("no se aprueba lo que la puerta ya rechazo", () => {
    const decision = gate(
      report("v1", [outcome("a", true)]),
      report("v2", [outcome("a", false)]),
      budget(),
    );
    expect(decision.outcome).toBe("rejected");
    expect(() =>
      approve(decision, { actorId: "aitor", reason: "me cae bien la version", at: new Date() }),
    ).toThrow(/no paso la puerta/);
  });

  it("una aprobacion sin quien o sin motivo no es una aprobacion", () => {
    const decision = gate(
      report("v1", [outcome("a", false)]),
      report("v2", [outcome("a", true)]),
      budget(),
    );
    expect(() =>
      approve(decision, { actorId: " ", reason: "mejora el caso a y baja el gasto", at: new Date() }),
    ).toThrow(/sin quien/);
    expect(() =>
      approve(decision, { actorId: "aitor", reason: "ok", at: new Date() }),
    ).toThrow(/sin motivo/);
  });

  it("aprobar deja apuntada la version a la que se vuelve", () => {
    const decision = gate(
      report("v1", [outcome("a", false)]),
      report("v2", [outcome("a", true)]),
      budget(),
    );
    const promotion = approve(decision, {
      actorId: "aitor",
      reason: "mejora el caso a sin gastar mas",
      at: new Date(),
    });
    expect(promotion.version).toBe("v2");
    expect(promotion.previous).toBe("v1");
    expect(revert(promotion)).toBe("v1");
  });
});
