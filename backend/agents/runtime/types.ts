export type AgentRole =
  | "supervisor"
  | "planner"
  | "executor"
  | "verifier"
  | "research"
  | "security"
  | "social";

export type RiskLevel = "low" | "medium" | "high" | "critical";

export interface ExecutionContext {
  readonly runId: string;
  readonly actorId: string;
  readonly role: AgentRole;
  readonly task: string;
  readonly startedAt: Date;
  readonly metadata: Record<string, unknown>;
  readonly signal?: (AbortSignal) | undefined;
}

export interface ToolRequest {
  readonly name: string;
  readonly input: unknown;
  readonly reason: string;
  readonly risk: RiskLevel;
  readonly idempotencyKey?: (string) | undefined;
}

/**
 * Lo que una herramienta sabe del modelo que la alimentó. Un paso que no llama
 * a un modelo (una consulta HTTP, una lectura de caché) lo deja sin rellenar en
 * vez de inventarse un consumo.
 */
export interface ToolUsage {
  readonly model?: (string) | undefined;
  readonly inputTokens?: (number) | undefined;
  readonly outputTokens?: (number) | undefined;
}

export interface ToolResult {
  readonly ok: boolean;
  readonly output?: (unknown) | undefined;
  readonly error?: (string) | undefined;
  readonly retryable?: (boolean) | undefined;
  readonly usage?: (ToolUsage) | undefined;
}

export interface WorkflowStep {
  readonly id: string;
  readonly description: string;
  readonly tool?: (ToolRequest) | undefined;
  readonly requiresApproval?: (boolean) | undefined;
}

export interface WorkflowPlan {
  readonly goal: string;
  readonly steps: WorkflowStep[];
  readonly risks: string[];
  readonly requiresApproval: boolean;
}

export interface WorkflowRunResult {
  readonly runId: string;
  readonly status: "completed" | "waiting_approval" | "failed" | "cancelled";
  readonly completedSteps: number;
  readonly outputs: ToolResult[];
  readonly error?: (string) | undefined;
}

export interface AuditEvent {
  readonly runId: string;
  readonly actorId: string;
  readonly type: "plan" | "tool_requested" | "tool_completed" | "approval_required" | "workflow_failed";
  readonly timestamp: Date;
  readonly data: Record<string, unknown>;
}

export type AuditSink = (event: AuditEvent) => void | Promise<void>;

/**
 * Telemetría del motor: una fila por ejecución y otra por paso ejecutado.
 *
 * El motor no sabe dónde se guardan ni cuánto cuesta un token; solo entrega lo
 * que ve (herramienta, tokens que la herramienta declaró, latencia y
 * resultado). El cálculo del coste vive en `src/lib/agent-telemetry.ts`, que es
 * el lado que conoce la tabla de precios.
 *
 * Todos los métodos son opcionales y ningún fallo suyo puede interrumpir una
 * ejecución: sin telemetría el motor se comporta exactamente igual que antes
 * de existir este contrato.
 */
export interface WorkflowTelemetry {
  runStarted?(event: RunTelemetryEvent): void | Promise<void>;
  stepFinished?(event: StepTelemetryEvent): void | Promise<void>;
  runFinished?(event: RunFinishedEvent): void | Promise<void>;
}

export interface RunTelemetryEvent {
  readonly runId: string;
  readonly actorId: string;
  readonly agent: string;
  readonly workflow: string;
  readonly task: string;
  readonly startedAt: Date;
}

export interface StepTelemetryEvent {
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
  readonly createdAt: Date;
}

export interface RunFinishedEvent {
  readonly runId: string;
  readonly status: WorkflowRunResult["status"];
  readonly finishedAt: Date;
  readonly error?: (string) | undefined;
}

/**
 * Quien decide los pasos.
 * El motor solo ejecuta: cualquier agente, humano o modelo que sepa devolver
 * un WorkflowPlan encaja aquí.
 */
export interface Planner {
  plan(task: string, metadata: Record<string, unknown>): Promise<WorkflowPlan>;
}
