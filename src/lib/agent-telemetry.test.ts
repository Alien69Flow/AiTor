import { requirePresent } from "./require-present";
import { describe, expect, it, vi } from "vitest";
import {
  AgentTelemetry,
  PostgrestTelemetryStore,
  aggregateBy,
  costUsdForModel,
  summarize,
  telemetryFromEnvironment,
  type AgentRunClose,
  type AgentRunOpen,
  type AgentStepInput,
  type AgentStepRecord,
  type TelemetryStore,
} from "./agent-telemetry";

class FakeStore implements TelemetryStore {
  readonly runs: AgentRunOpen[] = [];
  readonly closes: AgentRunClose[] = [];
  readonly steps: AgentStepRecord[] = [];
  failure: Error | undefined;

  async insertRun(run: AgentRunOpen): Promise<void> {
    if (this.failure) throw this.failure;
    this.runs.push(run);
  }

  async closeRun(close: AgentRunClose): Promise<void> {
    if (this.failure) throw this.failure;
    this.closes.push(close);
  }

  async insertStep(step: AgentStepRecord): Promise<void> {
    if (this.failure) throw this.failure;
    this.steps.push(step);
  }
}

const STARTED = new Date("2026-12-05T10:00:00.000Z");
const FINISHED = new Date("2026-12-05T10:00:05.000Z");

const openRun = (runId = "run-1"): AgentRunOpen => ({
  runId,
  actorId: "actor-1",
  agent: "executor",
  workflow: "demo",
  task: "mide esto",
  startedAt: STARTED,
});

const stepInput = (overrides: Partial<AgentStepInput> = {}): AgentStepInput => ({
  runId: "run-1",
  stepId: "s1",
  agent: "executor",
  workflow: "demo",
  tool: "llm.chat",
  model: "gemini-2.5-flash",
  tokensIn: 1_000_000,
  tokensOut: 1_000_000,
  latencyMs: 1234,
  ok: true,
  ...overrides,
});

const persisted = (overrides: Partial<AgentStepRecord> = {}): AgentStepRecord => ({
  runId: "run-1",
  stepId: "s1",
  agent: "executor",
  workflow: "demo",
  tool: "http.fetch",
  model: null,
  tokensIn: 0,
  tokensOut: 0,
  costUsd: null,
  latencyMs: 10,
  ok: true,
  error: null,
  createdAt: STARTED,
  ...overrides,
});

describe("tabla de precios", () => {
  it("cobra por millón de tokens de entrada y de salida", () => {
    expect(costUsdForModel("gemini-2.5-flash", 1_000_000, 1_000_000)).toBeCloseTo(2.8, 6);
    expect(costUsdForModel("gemini-2.5-flash", 1_000, 0)).toBeCloseTo(0.0003, 6);
  });

  it("deja el coste nulo cuando el modelo no tiene tarifa o no hay modelo", () => {
    expect(costUsdForModel("modelo-inventado", 1_000, 1_000)).toBeNull();
    expect(costUsdForModel(undefined, 1_000, 1_000)).toBeNull();
    expect(costUsdForModel(null, 0, 0)).toBeNull();
  });
});

describe("AgentTelemetry", () => {
  it("guarda el run y un paso correcto con tokens, coste y latencia", async () => {
    const store = new FakeStore();
    const telemetry = new AgentTelemetry(store);

    await telemetry.runStarted(openRun());
    await telemetry.stepFinished(stepInput());
    await telemetry.runFinished({ runId: "run-1", status: "completed", finishedAt: FINISHED });

    expect(store.runs).toHaveLength(1);
    expect(store.runs[0]).toMatchObject({ runId: "run-1", agent: "executor", workflow: "demo" });

    expect(store.steps).toHaveLength(1);
    expect(store.steps[0]).toMatchObject({
      runId: "run-1",
      stepId: "s1",
      tool: "llm.chat",
      model: "gemini-2.5-flash",
      tokensIn: 1_000_000,
      tokensOut: 1_000_000,
      latencyMs: 1234,
      ok: true,
      error: null,
    });
    expect(requirePresent(store.steps[0]).costUsd).toBeCloseTo(2.8, 6);

    expect(store.closes).toHaveLength(1);
    expect(store.closes[0]).toMatchObject({ runId: "run-1", status: "completed" });
  });

  it("guarda el fallo de herramienta con su motivo y sin coste inventado", async () => {
    const store = new FakeStore();
    const telemetry = new AgentTelemetry(store);

    await telemetry.runStarted(openRun());
    await telemetry.stepFinished(
      stepInput({
        stepId: "s2",
        tool: "rag.retrieve",
        model: undefined,
        tokensIn: 0,
        tokensOut: 0,
        latencyMs: 42,
        ok: false,
        error: "la fuente no responde",
      }),
    );
    await telemetry.runFinished({
      runId: "run-1",
      status: "failed",
      finishedAt: FINISHED,
      error: "la fuente no responde",
    });

    expect(store.steps).toHaveLength(1);
    expect(store.steps[0]).toMatchObject({
      stepId: "s2",
      ok: false,
      error: "la fuente no responde",
      latencyMs: 42,
    });
    expect(requirePresent(store.steps[0]).costUsd).toBeNull();
    expect(store.closes[0]).toMatchObject({ status: "failed", error: "la fuente no responde" });
  });

  it("no tumba la ejecución cuando el almacén falla", async () => {
    const store = new FakeStore();
    store.failure = new Error("sin red");
    const onError = vi.fn();
    const telemetry = new AgentTelemetry(store, { onError });

    await expect(telemetry.runStarted(openRun())).resolves.toBeUndefined();
    await expect(telemetry.stepFinished(stepInput())).resolves.toBeUndefined();
    await expect(
      telemetry.runFinished({ runId: "run-1", status: "completed", finishedAt: FINISHED }),
    ).resolves.toBeUndefined();

    expect(onError).toHaveBeenCalledTimes(3);
  });
});

describe("agregados", () => {
  const steps: AgentStepRecord[] = [
    persisted({ runId: "run-1", stepId: "s1", tool: "llm.chat", model: "gemini-2.5-flash", tokensIn: 100, tokensOut: 10, costUsd: 0.3, latencyMs: 20 }),
    persisted({ runId: "run-1", stepId: "s2", tool: "http.fetch", tokensIn: 0, tokensOut: 0, costUsd: 0.2, latencyMs: 30, ok: false, error: "timeout" }),
    persisted({ runId: "run-2", stepId: "s3", agent: "research", tool: "llm.chat", model: "gemini-2.5-flash", tokensIn: 50, tokensOut: 5, costUsd: 0.1, latencyMs: 10 }),
  ];

  it("suma coste, tokens, latencia y errores", () => {
    expect(summarize(steps)).toMatchObject({
      steps: 3,
      tokensIn: 150,
      tokensOut: 15,
      errors: 1,
      latencyMs: 60,
      unpricedSteps: 0,
    });
    expect(summarize(steps).costUsd).toBeCloseTo(0.6, 6);
  });

  it("agrupa por run, por agente y por herramienta", () => {
    const byRun = aggregateBy(steps, "runId");
    expect(requirePresent(byRun["run-1"]).steps).toBe(2);
    expect(requirePresent(byRun["run-1"]).costUsd).toBeCloseTo(0.5, 6);
    expect(requirePresent(byRun["run-2"]).steps).toBe(1);

    const byAgent = aggregateBy(steps, "agent");
    expect(requirePresent(byAgent["executor"]).steps).toBe(2);
    expect(requirePresent(byAgent["research"]).steps).toBe(1);
    expect(requirePresent(byAgent["executor"]).errors).toBe(1);

    const byTool = aggregateBy(steps, "tool");
    expect(requirePresent(byTool["llm.chat"]).steps).toBe(2);
    expect(requirePresent(byTool["llm.chat"]).costUsd).toBeCloseTo(0.4, 6);
    expect(requirePresent(byTool["http.fetch"]).errors).toBe(1);
  });

  it("cuenta aparte los pasos sin tarifa en vez de sumarlos como cero", () => {
    const mixed = [persisted({ costUsd: null }), persisted({ stepId: "s2", costUsd: 0.5 })];
    expect(summarize(mixed)).toMatchObject({ unpricedSteps: 1, costUsd: 0.5 });
  });
});

describe("PostgrestTelemetryStore", () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: (RequestInit) | undefined) => {
    calls.push({ url: String(input), init: init ?? {} });
    return { ok: true, status: 201 } as unknown as Response;
  }) as unknown as typeof fetch;

  it("escribe el paso en agent_steps con la clave de servicio", async () => {
    calls.length = 0;
    const store = new PostgrestTelemetryStore({
      url: "https://demo.supabase.co/",
      key: "service-key",
      fetchImpl,
    });

    await store.insertStep(persisted({ costUsd: 0.3 }));

    expect(calls).toHaveLength(1);
    expect(requirePresent(calls[0]).url).toBe("https://demo.supabase.co/rest/v1/agent_steps");
    expect(requirePresent(calls[0]).init.method).toBe("POST");
    const headers = requirePresent(calls[0]).init.headers as Record<string, string>;
    expect(headers["apikey"]).toBe("service-key");
    expect(headers["Authorization"]).toBe("Bearer service-key");
    expect(JSON.parse(String(requirePresent(calls[0]).init.body))).toMatchObject({
      run_id: "run-1",
      step_id: "s1",
      tool: "http.fetch",
      cost_usd: 0.3,
      latency_ms: 10,
      ok: true,
    });
  });

  it("cierra el run con un PATCH filtrado por run_id", async () => {
    calls.length = 0;
    const store = new PostgrestTelemetryStore({
      url: "https://demo.supabase.co",
      key: "service-key",
      fetchImpl,
    });

    await store.closeRun({ runId: "run 1", status: "completed", finishedAt: FINISHED });

    expect(requirePresent(calls[0]).url).toBe("https://demo.supabase.co/rest/v1/agent_runs?run_id=eq.run%201");
    expect(requirePresent(calls[0]).init.method).toBe("PATCH");
    expect(JSON.parse(String(requirePresent(calls[0]).init.body))).toMatchObject({ status: "completed" });
  });

  it("no monta almacén sin configuración y no lanza al escribir si PostgREST falla", async () => {
    expect(telemetryFromEnvironment({})).toBeUndefined();

    const failing = (async () => ({ ok: false, status: 401 }) as unknown as Response) as unknown as typeof fetch;
    const store = new PostgrestTelemetryStore({ url: "https://demo.supabase.co", key: "k", fetchImpl: failing });
    await expect(store.insertRun(openRun())).rejects.toThrow(/401/);
  });
});
