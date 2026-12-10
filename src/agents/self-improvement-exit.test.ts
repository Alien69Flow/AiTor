import { describe, expect, it } from "vitest";
import { exitCodeFor } from "./self-improvement-exit";
import { approverFromEnv } from "./self-improvement-run";

/** El env del job: sin las dos variables no hay aprobador. */
const SIN_APROBADOR: Record<string, string | undefined> = {};

const CON_APROBADOR: Record<string, string | undefined> = {
  AGENT_APPROVER_ID: "aitor",
  AGENT_APPROVER_CHANNEL: "local",
};

describe("codigo de salida del job de la puerta", () => {
  it("promoted sin aprobador en el env sale 1: la guarda cierra", () => {
    const verdict = exitCodeFor({
      status: "promoted",
      workflowStatus: "completed",
      approver: approverFromEnv(SIN_APROBADOR),
      error: undefined,
    });
    expect(verdict.code).toBe(1);
    expect(verdict.level).toBe("error");
    expect(verdict.message).toContain("se promovio sin aprobador");
  });

  it("sin aprobador, la pasada que no promueve sale 0", () => {
    const verdict = exitCodeFor({
      status: "waiting_approval",
      workflowStatus: "completed",
      approver: approverFromEnv(SIN_APROBADOR),
      error: undefined,
    });
    expect(verdict.code).toBe(0);
    expect(verdict.message).toContain("espera a una persona");
  });

  it("con aprobador en el env, promoted sale 0", () => {
    const verdict = exitCodeFor({
      status: "promoted",
      workflowStatus: "completed",
      approver: approverFromEnv(CON_APROBADOR),
      error: undefined,
    });
    expect(verdict.code).toBe(0);
    expect(verdict.message).toBe("fin: aprobada por aitor en local.");
  });

  it("un rechazo sale 1 aunque no haya aprobador", () => {
    const verdict = exitCodeFor({
      status: "rejected",
      workflowStatus: "completed",
      approver: approverFromEnv(SIN_APROBADOR),
      error: undefined,
    });
    expect(verdict.code).toBe(1);
    expect(verdict.message).toContain("no hay mejora medida");
  });

  it("un motor que no completa sale 1 antes de mirar la decision", () => {
    const verdict = exitCodeFor({
      status: "promoted",
      workflowStatus: "failed",
      approver: approverFromEnv(CON_APROBADOR),
      error: "unknown tool",
    });
    expect(verdict.code).toBe(1);
    expect(verdict.message).toContain("unknown tool");
  });

  it("un env a medias no es un aprobador, y promoted sigue saliendo 1", () => {
    const verdict = exitCodeFor({
      status: "promoted",
      workflowStatus: "completed",
      approver: approverFromEnv({ AGENT_APPROVER_ID: "aitor" }),
      error: undefined,
    });
    expect(verdict.code).toBe(1);
  });
});
