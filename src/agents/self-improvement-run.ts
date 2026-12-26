import { WorkflowEngine } from "../../backend/agents/runtime/workflowEngine.js";
import type { ToolRegistry } from "../../backend/agents/runtime/toolRegistry.js";
import type {
  AuditEvent,
  Planner,
  ToolResult,
  WorkflowRunResult,
} from "../../backend/agents/runtime/types.js";
import { approve, gate } from "./self-improvement";
import type { Approval, Budget, Decision, EvalReport, Promotion } from "./self-improvement";

/**
 * El camino real de una pasada: motor + auditoria + puerta, en ese orden.
 *
 * La puerta sola (`self-improvement.ts`) era una funcion que nadie llamaba. Aqui
 * se llama de verdad: se ejecuta `workflowEngine` con `audit`, se mide lo que
 * devolvio y ninguna pasada se da por buena sin pasar por `gate`. Si no hay
 * medicion, si se rompe un caso, si se excede un techo o si la version no
 * compite consigo misma, la pasada termina `rejected` con el motivo, y el
 * motor ya dejo su rastro en el audit.
 *
 * Lo que sigue sin existir: despliegue y aprobador real. El aprobador sale de
 * `env` y, sin el, la pasada se queda en `waiting_approval`: no se aprueba sola
 * ni asume un nombre por defecto.
 */

/** Variables del aprobador. Sin las dos primeras no hay aprobador. */
export const APPROVER_ACTOR = "AGENT_APPROVER_ID";
export const APPROVER_CHANNEL = "AGENT_APPROVER_CHANNEL";
export const APPROVAL_REASON = "AGENT_APPROVAL_REASON";

/** Quien aprueba y por que canal; sale de `env`, nunca del codigo. */
export interface ApproverConfig {
  readonly actorId: string;
  readonly channel: string;
}

/**
 * Sin identidad y canal no hay aprobador: devuelve `null` y la pasada espera.
 * No hay aprobador por defecto, y una variable vacia tampoco cuenta.
 */
export function approverFromEnv(env: Record<string, string | undefined>): ApproverConfig | null {
  const actorId = (env[APPROVER_ACTOR] ?? "").trim();
  const channel = (env[APPROVER_CHANNEL] ?? "").trim();
  if (actorId.length === 0 || channel.length === 0) return null;
  return { actorId, channel };
}

export interface PassOptions {
  readonly task: string;
  readonly actorId: string;
  readonly champion: EvalReport;
  readonly budget: Budget;
  readonly planner: Planner;
  readonly tools: ToolRegistry;
  readonly env: Record<string, string | undefined>;
  /**
   * La medicion de la pasada, a partir de lo que devolvio el motor. Sin esto no
   * hay nada que comparar y la pasada se rechaza: no se da por bueno lo que no
   * se ha medido.
   */
  readonly measure?: ((outputs: readonly ToolResult[]) => EvalReport) | undefined;
  readonly maxSteps?: (number) | undefined;
  readonly now?: (() => Date) | undefined;
}

export type PassStatus = "rejected" | "waiting_approval" | "promoted";

export interface PassResult {
  readonly status: PassStatus;
  readonly reasons: readonly string[];
  readonly workflow: WorkflowRunResult;
  readonly decision: Decision | null;
  readonly promotion: Promotion | null;
  readonly approver: ApproverConfig | null;
  readonly audit: readonly AuditEvent[];
}

/** Ejecuta una pasada: motor con audit, medicion obligatoria y puerta. */
export async function runSelfImprovementPass(options: PassOptions): Promise<PassResult> {
  const audit: AuditEvent[] = [];
  const approver = approverFromEnv(options.env);
  const engine = new WorkflowEngine(options.planner, options.tools);
  const workflow = await engine.run(options.task, {
    actorId: options.actorId,
    maxSteps: options.maxSteps,
    audit: (event) => {
      audit.push(event);
    },
    // Un paso marcado `requiresApproval` no se autoriza solo: solo con un
    // aprobador configurado. Sin el, el motor termina en `waiting_approval`.
    approve: async () => approver !== null,
  });

  const reasons: string[] = [];
  const waiting = (reason: string, decision: Decision | null): PassResult => {
    reasons.push(reason);
    return {
      status: "waiting_approval",
      reasons,
      workflow,
      decision,
      promotion: null,
      approver,
      audit,
    };
  };
  const rejected = (reason: string): PassResult => {
    reasons.push(reason);
    return { status: "rejected", reasons, workflow, decision: null, promotion: null, approver, audit };
  };

  if (workflow.status === "waiting_approval") {
    return waiting(
      approver === null
        ? "el plan tiene un paso que exige aprobacion y no hay aprobador configurado"
        : "el plan se quedo esperando aprobacion sin motivo registrado",
      null,
    );
  }
  if (workflow.status !== "completed") {
    return rejected(`la pasada no completo: ${workflow.error ?? workflow.status}`);
  }
  if (options.measure === undefined) {
    return rejected("sin medicion no se completa: la pasada no trae casos medidos");
  }

  const measured = options.measure(workflow.outputs);
  if (measured.outcomes.length === 0) {
    return rejected("sin medicion no se completa: la medicion no trae ni un caso");
  }

  const decision = gate(options.champion, measured, options.budget);
  if (decision.outcome === "rejected") {
    return rejected(decision.reasons.join(" · "));
  }

  if (approver === null) {
    return waiting(
      `sin aprobador configurado (${APPROVER_ACTOR} y ${APPROVER_CHANNEL}): no se aprueba sola`,
      decision,
    );
  }

  const approval: Approval = {
    actorId: approver.actorId,
    reason: (options.env[APPROVAL_REASON] ?? "").trim(),
    at: (options.now ?? (() => new Date()))(),
  };

  try {
    const promotion = approve(decision, approval);
    audit.push({
      runId: workflow.runId,
      actorId: approver.actorId,
      type: "approval_required",
      timestamp: approval.at,
      data: { approved: true, channel: approver.channel, reason: approval.reason },
    });
    reasons.push(...decision.reasons, `aprobada por ${approver.actorId} en ${approver.channel}`);
    return { status: "promoted", reasons, workflow, decision, promotion, approver, audit };
  } catch (error) {
    return waiting(
      `el aprobador no dejo motivo valido: ${error instanceof Error ? error.message : "no valido"}`,
      decision,
    );
  }
}
