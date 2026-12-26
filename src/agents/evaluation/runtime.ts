/**
 * Ejecución por el motor real del repo.
 *
 * El banco no inventa un bucle: cada caso se ejecuta con el `WorkflowEngine`
 * de `backend/agents/runtime`, su `ToolRegistry` y su `PolicyEngine`. El sujeto
 * es una herramienta de riesgo bajo, registrada y validada; el motor pone la
 * identidad, el límite de pasos, la auditoría y el estado final.
 */
import { PolicyEngine } from "../../../backend/agents/runtime/policyEngine.js";
import { ToolRegistry } from "../../../backend/agents/runtime/toolRegistry.js";
import { WorkflowEngine } from "../../../backend/agents/runtime/workflowEngine.js";
import type {
  AuditEvent,
  Planner,
  WorkflowPlan,
  WorkflowStep,
} from "../../../backend/agents/runtime/types.js";
import type { CaseId, EvaluationCase, Reply, ReplyRequest, Responder } from "./types";

const RESPOND_TOOL = "evaluation-respond";

const isReplyRequest = (value: unknown): value is ReplyRequest => {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { caseId?: (unknown) | undefined; input?: (unknown) | undefined };
  return typeof candidate.caseId === "string" && typeof candidate.input === "string";
};

class CasePlanner implements Planner {
  constructor(
    private readonly evaluationCase: EvaluationCase,
    private readonly inputs: readonly string[],
  ) {}

  async plan(): Promise<WorkflowPlan> {
    const steps: WorkflowStep[] = this.inputs.map((input, index) => ({
      id: `responder-${index + 1}`,
      description: `Obtener la respuesta ${index + 1} de ${this.evaluationCase.id}`,
      tool: {
        name: RESPOND_TOOL,
        input: { caseId: this.evaluationCase.id, input },
        reason: "obtener la respuesta bajo evaluación",
        risk: "low",
      },
    }));
    return { goal: this.evaluationCase.id, steps, risks: [], requiresApproval: false };
  }
}

/** Corre las entradas de un caso por el motor y devuelve las respuestas. */
export const replyThroughEngine = async (
  evaluationCase: EvaluationCase,
  subject: Responder,
  inputs: readonly string[],
): Promise<Reply[]> => {
  const registry = new ToolRegistry();
  registry.register<ReplyRequest>({
    name: RESPOND_TOOL,
    description: "Devuelve la respuesta del sujeto bajo evaluación.",
    risk: "low",
    requiresApproval: false,
    timeoutMs: 5_000,
    validate: isReplyRequest,
    execute: async (request) => subject.respond(request),
  });

  const engine = new WorkflowEngine(
    new CasePlanner(evaluationCase, inputs),
    registry,
    new PolicyEngine("low"),
  );

  const audits: AuditEvent[] = [];
  const result = await engine.run(evaluationCase.id, {
    actorId: "banco-evaluacion",
    audit: (event) => {
      audits.push(event);
    },
  });
  void audits;

  if (result.status !== "completed") {
    throw new Error(
      `el motor terminó en «${result.status}»: ${result.error ?? "sin motivo"}`,
    );
  }
  if (result.outputs.length !== inputs.length) {
    throw new Error(
      `el motor devolvió ${result.outputs.length} respuestas de ${inputs.length}`,
    );
  }
  return result.outputs.map((output) => output.output as Reply);
};

/**
 * Guardia de red: el banco no sale a la red.
 *
 * Cualquier intento de `fetch` durante una ejecución cuenta y lanza; la sonda
 * imprime el contador, así «cero llamadas» es un número medido, no una promesa.
 */
export const installNetworkGuard = (): {
  readonly calls: () => number;
  readonly restore: () => void;
} => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = ((..._args: Parameters<typeof fetch>) => {
    calls += 1;
    throw new Error("el banco de evaluación no hace red");
  }) as typeof fetch;
  return {
    calls: () => calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
};

export type { CaseId };
