/**
 * El codigo de salida del job de la puerta: lo unico que decide si una pasada
 * cuenta como verde.
 *
 * Vive aparte del script para poder probar la guarda sin lanzar un proceso, y
 * `scripts/run-agents-improvement.ts` solo imprime lo que devuelve esto: las
 * cadenas y el orden son los mismos que tenia el script.
 *
 * Fallo cerrado: `promoted` sin aprobador es 1. El aprobador solo puede venir
 * de `env` (`approverFromEnv`), asi que sin `AGENT_APPROVER_ID` ni
 * `AGENT_APPROVER_CHANNEL` no hay aprobador, y una promocion en ese estado solo
 * puede ser un fallo del camino, no un verde.
 */

export type PassStatus = "rejected" | "waiting_approval" | "promoted";
export type WorkflowStatus = "completed" | "waiting_approval" | "failed" | "cancelled";

/** Quien aprueba y por que canal. Sale de `env`, nunca del codigo. */
export interface ExitApprover {
  readonly actorId: string;
  readonly channel: string;
}

export interface ExitInput {
  readonly status: PassStatus;
  readonly workflowStatus: WorkflowStatus;
  readonly approver: ExitApprover | null;
  readonly error: string | undefined;
}

export interface ExitVerdict {
  readonly code: 0 | 1;
  readonly level: "log" | "error";
  readonly message: string;
}

/** El codigo de salida, con el motivo que el script escribe tal cual. */
export function exitCodeFor(input: ExitInput): ExitVerdict {
  if (input.workflowStatus !== "completed") {
    return {
      code: 1,
      level: "error",
      message: `el motor no completo la pasada: ${input.error ?? input.workflowStatus}`,
    };
  }
  if (input.status === "promoted") {
    if (input.approver === null) {
      return {
        code: 1,
        level: "error",
        message: "la pasada se promovio sin aprobador: eso no puede pasar",
      };
    }
    return {
      code: 0,
      level: "log",
      message: `fin: aprobada por ${input.approver.actorId} en ${input.approver.channel}.`,
    };
  }
  if (input.status === "waiting_approval") {
    return {
      code: 0,
      level: "log",
      message: "fin: la pasada espera a una persona, que es donde tiene que quedarse.",
    };
  }
  return {
    code: 1,
    level: "error",
    message: "fin: la pasada se rechazo; no hay mejora medida que valga.",
  };
}
