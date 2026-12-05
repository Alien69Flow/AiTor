import { describe, expect, it } from "vitest";
import { ToolRegistry } from "../backend/agents/runtime/toolRegistry.js";
import { WorkflowEngine } from "../backend/agents/runtime/workflowEngine.js";
import type { Planner, WorkflowPlan } from "../backend/agents/runtime/types.js";
import {
  AgentTelemetry,
  type AgentRunClose,
  type AgentRunOpen,
  type AgentStepRecord,
  type TelemetryStore,
} from "../src/lib/agent-telemetry";

class FakeStore implements TelemetryStore {
  readonly runs: AgentRunOpen[] = [];
  readonly closes: AgentRunClose[] = [];
  readonly steps: AgentStepRecord[] = [];
  stepFailure: Error | undefined;

  async insertRun(run: AgentRunOpen): Promise<void> {
    this.runs.push(run);
  }

  async closeRun(close: AgentRunClose): Promise<void> {
    this.closes.push(close);
  }

  async insertStep(step: AgentStepRecord): Promise<void> {
    if (this.stepFailure) throw this.stepFailure;
    this.steps.push(step);
  }
}

/**
 * Entrada válida por herramienta: el plan tiene que traer datos que la
 * herramienta acepte, o el registro la rechaza antes de ejecutarla y el paso
 * falla por la entrada y no por lo que se quiere medir.
 */
const inputs: Record<string, unknown> = {
  "http.fetch": { url: "https://a.test" },
  "llm.chat": {},
};

const planOf = (...tools: string[]): Planner => ({
  plan: async (): Promise<WorkflowPlan> => ({
    goal: "objetivo del plan",
    steps: tools.map((tool, index) => ({
      id: `s${index + 1}`,
      description: `paso ${index + 1}`,
      tool: { name: tool, input: inputs[tool] ?? {}, reason: "prueba", risk: "low" },
    })),
    risks: [],
    requiresApproval: false,
  }),
});

const registry = (): ToolRegistry => {
  const tools = new ToolRegistry();
  tools.register({
    name: "http.fetch",
    description: "lee una URL sin modelo de por medio",
    risk: "low",
    requiresApproval: false,
    timeoutMs: 1_000,
    validate: (input): input is { url: string } =>
      typeof (input as { url?: unknown }).url === "string",
    execute: async (input: { url: string }) => ({ url: input.url, body: "ok" }),
  });
  tools.register({
    name: "llm.chat",
    description: "llama a un modelo y declara su consumo",
    risk: "low",
    requiresApproval: false,
    timeoutMs: 1_000,
    validate: (): boolean => true,
    execute: async () => ({
      answer: "hola",
      usage: { model: "gemini-2.5-flash", inputTokens: 1_000_000, outputTokens: 0 },
    }),
  });
  tools.register({
    name: "tool.invalido",
    description: "rechaza cualquier entrada",
    risk: "low",
    requiresApproval: false,
    timeoutMs: 1_000,
    validate: (): boolean => false,
    execute: async () => ({ nunca: true }),
  });
  return tools;
};

describe("runtime con telemetría", () => {
  it("emite un registro por run y otro por cada paso, con los tokens que declara la herramienta", async () => {
    const store = new FakeStore();
    const engine = new WorkflowEngine(planOf("http.fetch", "llm.chat"), registry());

    const result = await engine.run("tarea de prueba", {
      actorId: "actor-1",
      workflow: "telemetria-demo",
      telemetry: new AgentTelemetry(store, { now: () => new Date("2026-12-05T10:00:00.000Z") }),
    });

    expect(result.status).toBe("completed");
    expect(result.outputs).toHaveLength(2);
    expect(result.outputs.every((output) => output.ok)).toBe(true);

    expect(store.runs).toHaveLength(1);
    expect(store.runs[0]).toMatchObject({
      runId: result.runId,
      actorId: "actor-1",
      agent: "executor",
      workflow: "telemetria-demo",
      task: "tarea de prueba",
    });

    expect(store.steps).toHaveLength(2);
    expect(store.steps[0]).toMatchObject({
      runId: result.runId,
      stepId: "s1",
      tool: "http.fetch",
      ok: true,
      tokensIn: 0,
      tokensOut: 0,
      error: null,
    });
    expect(store.steps[0].costUsd).toBeNull();
    expect(store.steps[0].latencyMs).toBeGreaterThanOrEqual(0);

    expect(store.steps[1]).toMatchObject({
      stepId: "s2",
      tool: "llm.chat",
      model: "gemini-2.5-flash",
      tokensIn: 1_000_000,
      tokensOut: 0,
      ok: true,
    });
    expect(store.steps[1].costUsd).toBeCloseTo(0.3, 6);

    expect(store.closes).toHaveLength(1);
    expect(store.closes[0]).toMatchObject({ runId: result.runId, status: "completed" });
  });

  it("registra el fallo de herramienta y cierra el run como fallido", async () => {
    const store = new FakeStore();
    const engine = new WorkflowEngine(planOf("tool.invalido"), registry());

    const result = await engine.run("tarea que falla", {
      actorId: "actor-2",
      telemetry: new AgentTelemetry(store),
    });

    expect(result.status).toBe("failed");
    expect(store.runs[0]).toMatchObject({ workflow: "objetivo del plan" });
    expect(store.steps).toHaveLength(1);
    expect(store.steps[0]).toMatchObject({ tool: "tool.invalido", ok: false });
    expect(store.steps[0].error).toContain("Invalid input for tool");
    expect(store.steps[0].costUsd).toBeNull();
    expect(store.closes[0]).toMatchObject({ status: "failed" });
    expect(store.closes[0].error).toContain("Invalid input for tool");
  });

  it("sin telemetría la ejecución da exactamente el mismo resultado", async () => {
    const engine = new WorkflowEngine(planOf("http.fetch", "llm.chat"), registry());

    const result = await engine.run("tarea de prueba", { actorId: "actor-3" });

    expect(result.status).toBe("completed");
    expect(result.completedSteps).toBe(2);
    expect(result.outputs).toHaveLength(2);
    expect(result.outputs[0]).toMatchObject({ ok: true });
  });

  it("si el almacén falla, el agente termina igual", async () => {
    const store = new FakeStore();
    store.stepFailure = new Error("almacén caído");
    const engine = new WorkflowEngine(planOf("http.fetch"), registry());

    const result = await engine.run("tarea con almacén caído", {
      actorId: "actor-4",
      telemetry: new AgentTelemetry(store),
    });

    expect(result.status).toBe("completed");
    expect(result.outputs).toHaveLength(1);
    expect(store.runs).toHaveLength(1);
    expect(store.closes[0]).toMatchObject({ status: "completed" });
  });
});
