import { describe, expect, it } from "vitest";
import { ToolRegistry } from "../../backend/agents/runtime/toolRegistry.js";
import type { ToolDefinition } from "../../backend/agents/runtime/toolRegistry.js";
import type { Planner, WorkflowPlan } from "../../backend/agents/runtime/types.js";
import { approverFromEnv, runSelfImprovementPass } from "./self-improvement-run";
import type { PassOptions } from "./self-improvement-run";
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

const probe: ToolDefinition<string> = {
  name: "prueba.medir",
  description: "devuelve la marca que recibe",
  risk: "low",
  requiresApproval: false,
  timeoutMs: 1_000,
  validate: (input): input is string => typeof input === "string",
  execute: async (input) => `medido:${input}`,
};

const newTools = (): ToolRegistry => {
  const registry = new ToolRegistry();
  registry.register(probe);
  return registry;
};

const newPlanner = (toolName = "prueba.medir", requiresApproval = false): Planner => ({
  async plan(task): Promise<WorkflowPlan> {
    return {
      goal: task,
      steps: [
        {
          id: "paso-1",
          description: "mide la pasada",
          tool: { name: toolName, input: "una", reason: "medir la pasada", risk: "low" },
          requiresApproval,
        },
      ],
      risks: [],
      requiresApproval,
    };
  },
});

const champion = report("v1", [outcome("a", true, 100, 20), outcome("b", false, 100, 20)]);

const base = (over: Partial<PassOptions> = {}): PassOptions => ({
  task: "una pasada candidata",
  actorId: "tests",
  champion,
  budget: budget(),
  planner: newPlanner(),
  tools: newTools(),
  env: {},
  ...over,
});

const withApprover = {
  AGENT_APPROVER_ID: "aitor",
  AGENT_APPROVER_CHANNEL: "telegram",
  AGENT_APPROVAL_REASON: "mejora el caso a sin gastar mas",
};

describe("camino real de la puerta", () => {
  it("una pasada sin medicion no se completa", async () => {
    const result = await runSelfImprovementPass(base());
    expect(result.workflow.status).toBe("completed");
    expect(result.status).toBe("rejected");
    expect(result.reasons.join(" ")).toContain("sin medicion no se completa");
    expect(result.promotion).toBeNull();
  });

  it("una medicion vacia tampoco vale como medicion", async () => {
    const result = await runSelfImprovementPass(base({ measure: () => report("v2", []) }));
    expect(result.status).toBe("rejected");
    expect(result.reasons.join(" ")).toContain("ni un caso");
  });

  it("una pasada que rompe un caso no completa aunque tenga aprobador", async () => {
    const result = await runSelfImprovementPass(
      base({
        env: withApprover,
        measure: () =>
          report("v2", [outcome("a", false, 100, 20), outcome("b", true, 100, 20)]),
      }),
    );
    expect(result.status).toBe("rejected");
    expect(result.reasons.join(" ")).toContain("rompe lo que ya funcionaba: a");
    expect(result.promotion).toBeNull();
  });

  it("una pasada por encima del techo de tokens no completa", async () => {
    const result = await runSelfImprovementPass(
      base({
        champion: report("v1", [outcome("a", false)]),
        budget: budget({ maxTokensPerRun: 8_000 }),
        env: withApprover,
        measure: () => report("v2", [outcome("a", true, 9_000, 20)]),
      }),
    );
    expect(result.status).toBe("rejected");
    expect(result.reasons.join(" ")).toContain("por encima del techo 8000");
  });

  it("una mejora no se autoaprueba sin aprobador configurado", async () => {
    const result = await runSelfImprovementPass(
      base({
        champion: report("v1", [outcome("a", false)]),
        measure: () => report("v2", [outcome("a", true)]),
      }),
    );
    expect(result.status).toBe("waiting_approval");
    expect(result.promotion).toBeNull();
    expect(result.reasons.join(" ")).toContain("no se aprueba sola");
  });

  it("con aprobador pero sin motivo se queda esperando", async () => {
    const result = await runSelfImprovementPass(
      base({
        champion: report("v1", [outcome("a", false)]),
        env: { AGENT_APPROVER_ID: "aitor", AGENT_APPROVER_CHANNEL: "telegram" },
        measure: () => report("v2", [outcome("a", true)]),
      }),
    );
    expect(result.status).toBe("waiting_approval");
    expect(result.promotion).toBeNull();
    expect(result.reasons.join(" ")).toContain("motivo valido");
  });

  it("con aprobador y motivo si promueve, y lo deja en el audit", async () => {
    const result = await runSelfImprovementPass(
      base({
        champion: report("v1", [outcome("a", false)]),
        env: withApprover,
        measure: () => report("v2", [outcome("a", true)]),
      }),
    );
    expect(result.status).toBe("promoted");
    expect(result.promotion?.previous).toBe("v1");
    expect(result.audit.some((event) => event.type === "plan")).toBe(true);
    expect(
      result.audit.some(
        (event) =>
          event.type === "approval_required" &&
          (event.data as { approved?: (boolean) | undefined }).approved === true,
      ),
    ).toBe(true);
  });

  it("un paso que exige aprobacion espera si no hay aprobador", async () => {
    const result = await runSelfImprovementPass(
      base({
        planner: newPlanner("prueba.medir", true),
        measure: () => report("v2", [outcome("a", true)]),
      }),
    );
    expect(result.workflow.status).toBe("waiting_approval");
    expect(result.status).toBe("waiting_approval");
  });

  it("si el motor falla, la pasada queda rechazada con el motivo", async () => {
    const result = await runSelfImprovementPass(
      base({
        planner: newPlanner("no.existe"),
        measure: () => report("v2", [outcome("a", true)]),
      }),
    );
    expect(result.workflow.status).toBe("failed");
    expect(result.status).toBe("rejected");
    expect(result.reasons.join(" ")).toContain("la pasada no completo");
  });

  it("sin identidad o sin canal no hay aprobador", () => {
    expect(approverFromEnv({})).toBeNull();
    expect(approverFromEnv({ AGENT_APPROVER_ID: "aitor" })).toBeNull();
    expect(approverFromEnv({ AGENT_APPROVER_CHANNEL: "telegram" })).toBeNull();
    expect(
      approverFromEnv({ AGENT_APPROVER_ID: " aitor ", AGENT_APPROVER_CHANNEL: " telegram " }),
    ).toEqual({ actorId: "aitor", channel: "telegram" });
  });
});
