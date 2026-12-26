/**
 * Telemetría de ejecuciones del runtime de agentes (F1 del plan de automejora).
 *
 * El runtime no sabe cuánto cuesta un token: entrega herramienta, tokens que la
 * herramienta declaró, latencia y resultado. Aquí se calcula el coste con una
 * tabla de precios explícita y se guarda en un almacén durable (Postgres vía
 * PostgREST), nunca en memoria del proceso: si el proceso muere, la medida
 * sigue.
 *
 * Sin `SUPABASE_URL` y una clave de servicio no hay almacén y no se emite nada;
 * el runtime continúa igual. Tampoco se inventa un consumo: un paso que no pasa
 * por un modelo guarda tokens 0 y coste nulo, que es distinto de coste cero.
 */

export type AgentRunStatus = "running" | "completed" | "failed" | "waiting_approval" | "cancelled";

/**
 * Precios declarados por el operador, en dólares por millón de tokens.
 *
 * No hay tarifas en el repositorio fuera de esta tabla: si un modelo no está
 * aquí, su coste queda nulo (`null`) en vez de cero, para que la ausencia se
 * vea en los agregados en lugar de esconderse.
 */
export interface ModelPrice {
  readonly inputPerMillionUsd: number;
  readonly outputPerMillionUsd: number;
  readonly note: string;
}

export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  "gemini-2.5-flash": {
    inputPerMillionUsd: 0.3,
    outputPerMillionUsd: 2.5,
    note: "Modelo general del orquestador (backend/agents/orchestrator.ts).",
  },
  "gemini-3.8-flash": {
    inputPerMillionUsd: 0.75,
    outputPerMillionUsd: 3.75,
    note: "Tarifa del ADR del juez mientras esté vigente; ajústala aquí si cambia.",
  },
};

export interface AgentRunOpen {
  readonly runId: string;
  readonly actorId: string;
  readonly agent: string;
  readonly workflow: string;
  readonly task: string;
  readonly startedAt: Date;
}

export interface AgentStepInput {
  readonly runId: string;
  readonly stepId: string;
  readonly agent: string;
  readonly workflow: string;
  readonly tool: string;
  readonly model?: (string) | undefined;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly latencyMs: number;
  readonly ok: boolean;
  readonly error?: (string) | undefined;
  readonly createdAt?: (Date) | undefined;
}

export interface AgentRunClose {
  readonly runId: string;
  readonly status: AgentRunStatus;
  readonly finishedAt: Date;
  readonly error?: (string) | undefined;
}

/** Un paso ya valorado, que es lo que se persiste y lo que se agrega. */
export interface AgentStepRecord {
  readonly runId: string;
  readonly stepId: string;
  readonly agent: string;
  readonly workflow: string;
  readonly tool: string;
  readonly model: string | null;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly costUsd: number | null;
  readonly latencyMs: number;
  readonly ok: boolean;
  readonly error: string | null;
  readonly createdAt: Date;
}

/** El puerto: lo único que el recorder necesita del mundo exterior. */
export interface TelemetryStore {
  insertRun(run: AgentRunOpen): Promise<void>;
  closeRun(close: AgentRunClose): Promise<void>;
  insertStep(step: AgentStepRecord): Promise<void>;
}

export interface AgentTelemetryOptions {
  readonly now?: (() => Date) | undefined;
  readonly onError?: ((error: unknown) => void) | undefined;
}

const MICRO = 1_000_000;

const roundToMicroUsd = (value: number): number => Math.round(value * MICRO) / MICRO;

/**
 * Coste en dólares de una llamada a un modelo. `null` si el modelo no está en
 * la tabla: mejor un hueco visible que un cero que parece gratis.
 */
export function costUsdForModel(
  model: string | null | undefined,
  tokensIn: number,
  tokensOut: number,
): number | null {
  if (!model) return null;
  const price = MODEL_PRICES[model];
  if (!price) return null;
  const input = (Math.max(0, tokensIn) / MICRO) * price.inputPerMillionUsd;
  const output = (Math.max(0, tokensOut) / MICRO) * price.outputPerMillionUsd;
  return roundToMicroUsd(input + output);
}

/**
 * Recorder: convierte lo que ve el motor en registros valorados y los entrega
 * al almacén. Un fallo del almacén no se propaga nunca; se avisa por
 * `onError` para que quien lo monte decida si lo registra.
 */
export class AgentTelemetry {
  constructor(
    private readonly store: TelemetryStore,
    private readonly options: AgentTelemetryOptions = {},
  ) {}

  async runStarted(run: AgentRunOpen): Promise<void> {
    await this.guard(() => this.store.insertRun(run));
  }

  async stepFinished(step: AgentStepInput): Promise<void> {
    const record: AgentStepRecord = {
      runId: step.runId,
      stepId: step.stepId,
      agent: step.agent,
      workflow: step.workflow,
      tool: step.tool,
      model: step.model ?? null,
      tokensIn: Math.max(0, step.tokensIn),
      tokensOut: Math.max(0, step.tokensOut),
      costUsd: costUsdForModel(step.model, step.tokensIn, step.tokensOut),
      latencyMs: Math.max(0, step.latencyMs),
      ok: step.ok,
      error: step.error ?? null,
      createdAt: step.createdAt ?? this.now(),
    };
    await this.guard(() => this.store.insertStep(record));
  }

  async runFinished(run: AgentRunClose): Promise<void> {
    await this.guard(() => this.store.closeRun(run));
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private async guard(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      this.options.onError?.(error);
    }
  }
}

/**
 * Almacén durable: dos tablas en Postgres detrás de PostgREST
 * (`agent_runs` y `agent_steps`, migración 20261205140000_agent_telemetry).
 *
 * Escribe con la clave de servicio, que es la única que puede tocar estas
 * tablas: no hay política RLS que abra la telemetría a un usuario.
 */
export interface PostgrestTelemetryOptions {
  readonly url: string;
  readonly key: string;
  readonly fetchImpl?: (typeof fetch) | undefined;
}

type EnvLike = Record<string, string | undefined>;

const readProcessEnv = (): EnvLike => {
  const candidate = globalThis as { process?: ({ env?: EnvLike }) | undefined | undefined } };
  return candidate.process?.env ?? {};
};

export class PostgrestTelemetryStore implements TelemetryStore {
  private readonly baseUrl: string;
  private readonly key: string;
  private readonly fetchImpl: typeof fetch | undefined;

  constructor(options: PostgrestTelemetryOptions) {
    this.baseUrl = options.url.replace(/\/+$/, "");
    this.key = options.key;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  /**
   * Sin URL y clave de servicio devuelve `undefined`: el runtime sigue sin
   * telemetría en vez de fallar por configuración ausente.
   */
  static fromEnvironment(env: EnvLike = readProcessEnv()): PostgrestTelemetryStore | undefined {
    const url = env["SUPABASE_URL"] ?? env["VITE_SUPABASE_URL"];
    const key = env["SUPABASE_SERVICE_ROLE_KEY"] ?? env["SUPABASE_SERVICE_KEY"];
    if (!url || !key) return undefined;
    return new PostgrestTelemetryStore({ url, key });
  }

  async insertRun(run: AgentRunOpen): Promise<void> {
    await this.request("POST", "agent_runs", {
      run_id: run.runId,
      actor_id: run.actorId,
      agent: run.agent,
      workflow: run.workflow,
      task: run.task,
      status: "running",
      started_at: run.startedAt.toISOString(),
    });
  }

  async closeRun(close: AgentRunClose): Promise<void> {
    const filter = `agent_runs?run_id=eq.${encodeURIComponent(close.runId)}`;
    await this.request("PATCH", filter, {
      status: close.status,
      finished_at: close.finishedAt.toISOString(),
      error: close.error ?? null,
    });
  }

  async insertStep(step: AgentStepRecord): Promise<void> {
    await this.request("POST", "agent_steps", {
      run_id: step.runId,
      step_id: step.stepId,
      agent: step.agent,
      workflow: step.workflow,
      tool: step.tool,
      model: step.model,
      tokens_in: step.tokensIn,
      tokens_out: step.tokensOut,
      cost_usd: step.costUsd,
      latency_ms: step.latencyMs,
      ok: step.ok,
      error: step.error,
      created_at: step.createdAt.toISOString(),
    });
  }

  private async request(method: "POST" | "PATCH", path: string, body: unknown): Promise<void> {
    const doFetch = this.fetchImpl;
    if (!doFetch) throw new Error("fetch no está disponible en este entorno");
    const response = await doFetch(`${this.baseUrl}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: this.key,
        Authorization: `Bearer ${this.key}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(`PostgREST respondió ${response.status} en ${path}`);
    }
  }
}

/** Lo que cuesta un conjunto de pasos, y cuántos fallaron. */
export interface CostSummary {
  readonly steps: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly costUsd: number;
  readonly errors: number;
  readonly latencyMs: number;
  /** Pasos con coste desconocido (modelo sin tarifa). */
  readonly unpricedSteps: number;
}

export type AggregateKey = "runId" | "agent" | "tool" | "workflow";

export function summarize(steps: readonly AgentStepRecord[]): CostSummary {
  let tokensIn = 0;
  let tokensOut = 0;
  let costUsd = 0;
  let errors = 0;
  let latencyMs = 0;
  let unpricedSteps = 0;
  for (const step of steps) {
    tokensIn += step.tokensIn;
    tokensOut += step.tokensOut;
    if (step.costUsd === null) unpricedSteps += 1;
    else costUsd += step.costUsd;
    if (!step.ok) errors += 1;
    latencyMs += step.latencyMs;
  }
  return {
    steps: steps.length,
    tokensIn,
    tokensOut,
    costUsd: roundToMicroUsd(costUsd),
    errors,
    latencyMs,
    unpricedSteps,
  };
}

/**
 * Agregado por run, por agente, por herramienta o por workflow: lo que hace
 * falta para poder decir qué cuesta una conversación y qué cuesta un ciclo.
 */
export function aggregateBy(
  steps: readonly AgentStepRecord[],
  key: AggregateKey,
): Record<string, CostSummary> {
  const groups = new Map<string, AgentStepRecord[]>();
  for (const step of steps) {
    const name = step[key];
    const bucket = groups.get(name);
    if (bucket) bucket.push(step);
    else groups.set(name, [step]);
  }
  const result: Record<string, CostSummary> = {};
  for (const [name, bucket] of groups) result[name] = summarize(bucket);
  return result;
}

/**
 * Sink listo para el motor, montado desde el entorno. Sin configuración
 * devuelve `undefined` y el motor ejecuta igual, sin telemetría.
 */
export function telemetryFromEnvironment(
  env: EnvLike = readProcessEnv(),
  options: AgentTelemetryOptions = {},
): AgentTelemetry | undefined {
  const store = PostgrestTelemetryStore.fromEnvironment(env);
  return store ? new AgentTelemetry(store, options) : undefined;
}
