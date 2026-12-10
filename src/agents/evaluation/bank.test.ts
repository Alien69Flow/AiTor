import { describe, expect, it } from "vitest";
import { runBank } from "./runner";

describe("banco de evaluación", () => {
  it("los seis fixtures están verdes, sin red y sin claves", async () => {
    const report = await runBank();

    expect(report.networkCalls).toBe(0);
    expect(report.cases.map((caseReport) => caseReport.caseId)).toEqual([
      "E1",
      "E2",
      "E3",
      "E4",
      "E5",
      "E6",
    ]);
    for (const caseReport of report.cases) {
      expect(caseReport.passed, caseReport.caseId).toBe(true);
      expect(caseReport.inputs).toBe(3);
      expect(caseReport.assertions.every((assertion) => assertion.passed)).toBe(true);
    }
    expect(report.green).toBe(true);
  }, 20_000);

  it("cada mutación primaria pone en rojo la aserción que declara", async () => {
    const report = await runBank();

    for (const mutation of report.mutations) {
      expect(mutation.caught, `${mutation.mutationId}: falta ${mutation.missing.join(", ")}`).toBe(true);
      expect(mutation.missing).toEqual([]);
      expect(mutation.red.length).toBeGreaterThan(0);
    }
  }, 20_000);
});
