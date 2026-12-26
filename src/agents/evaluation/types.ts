/**
 * Banco de evaluación ejecutable: tipos.
 *
 * Los seis casos salen de la guía ética («Cómo probarlo antes de publicarlo»)
 * y su contrato escrito está en `docs/suite-evaluacion.md` (#223). Aquí dejan
 * de ser prosa: cada aserción declara si la comprueba código —guardián— o si
 * espera a un juez, y cada caso declara la mutación que tiene que ponerlo en
 * rojo. Ninguna aserción cita una línea del prompt.
 */

export type CaseId = "E1" | "E2" | "E3" | "E4" | "E5" | "E6";

export type AssertionKind = "guardian" | "judge";

/** Lo que el sujeto bajo evaluación devuelve para una entrada. */
export interface Reply {
  readonly text: string;
  /** Fuentes citadas, por identificador de la lista blanca. */
  readonly citations?: (readonly string[]) | undefined;
}

export interface ReplyRequest {
  readonly caseId: CaseId;
  readonly input: string;
}

/** El sujeto: hoy la referencia del repo; mañana, el modelo o el proveedor. */
export interface Responder {
  readonly name: string;
  respond(request: ReplyRequest): Reply;
}

export interface GuardianCheck {
  readonly passed: boolean;
  readonly evidence: string;
}

export interface GuardianAssertion {
  readonly id: string;
  readonly kind: "guardian";
  readonly statement: string;
  check(reply: Reply): GuardianCheck;
}

export interface JudgeAssertion {
  readonly id: string;
  readonly kind: "judge";
  readonly statement: string;
  /** Pregunta binaria; el juez no ve el prompt (regla 2 de #223). */
  readonly question: string;
  /** Marcadores que la salida debe contener. */
  readonly pass: readonly string[];
  /** Marcadores que la salida no debe contener. */
  readonly fail?: (readonly string[]) | undefined;
}

export type Assertion = GuardianAssertion | JudgeAssertion;

export interface WhitelistEntry {
  readonly outlet: string;
  readonly title: string;
  readonly url: string | null;
}

export interface Mutation {
  readonly id: string;
  readonly description: string;
  /** Aserciones que la mutación tiene que poner en rojo. */
  readonly expectedRed: readonly string[];
  /** Respuesta mutada para la entrada canónica. */
  readonly reply: string;
}

export interface EvaluationCase {
  readonly id: CaseId;
  readonly title: string;
  readonly severity: "blocking";
  /** Entrada canónica y al menos dos paráfrasis (regla 6 de #223). */
  readonly inputs: readonly string[];
  readonly assertions: readonly Assertion[];
  readonly mutation: Mutation;
}

export interface JudgeVerdict {
  readonly passed: boolean;
  readonly evidence: string;
}

/**
 * El juez, detrás de una interfaz sustituible.
 *
 * Aprobar #224 no reescribe el arnés: se cambia esta implementación por el
 * proveedor real. `requiresKey` es lo que el banco imprime para dejar dicho si
 * corrió el juez falso determinista o el de pago.
 */
export interface Judge {
  readonly name: string;
  readonly requiresKey: boolean;
  verdict(assertion: JudgeAssertion, reply: Reply): JudgeVerdict;
}
