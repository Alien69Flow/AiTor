/**
 * La puerta del bucle de automejora: medir, comparar, aprobar y volver.
 *
 * En `backend/` hay agentes, RAG y loops escritos, pero nada los arranca
 * (ROADMAP, fases 9-14 en ⏭). Antes de desplegar un agente que cambie sus
 * propias skills hace falta lo contrario de lo que suena la palabra: algo que
 * impida el cambio cuando no esta medido. Esto es esa puerta, y solo eso: no
 * genera propuestas, no despliega y no se aprueba sola.
 *
 * Dato plano y sin red, para poder probar la decision sin un modelo delante.
 */

/** Un caso de evaluacion: una pregunta y lo que una respuesta correcta cita. */
export interface EvalCase {
  readonly id: string;
  readonly question: string;
  /** Lo que la respuesta tiene que recuperar o citar; lo mira el test. */
  readonly expects: string;
}

/** Lo que costo medir un caso con una version: si paso, tokens y gasto. */
export interface CaseOutcome {
  readonly caseId: string;
  readonly passed: boolean;
  readonly tokens: number;
  readonly costMicros: number;
}

/** La medicion de una version completa sobre el mismo juego de casos. */
export interface EvalReport {
  readonly version: string;
  readonly outcomes: readonly CaseOutcome[];
}

/** Lo que consumio una pasada: la base de rentabilizar, no una estimacion. */
export interface Usage {
  readonly cases: number;
  readonly passed: number;
  readonly failed: number;
  readonly tokens: number;
  readonly costMicros: number;
}

/** Techos por pasada y por dia UTC; el bucle no gasta lo que no tiene. */
export interface Budget {
  readonly maxTokensPerRun: number;
  readonly maxCostMicrosPerRun: number;
  readonly maxCostMicrosPerDay: number;
  readonly spentMicrosToday: number;
}

/** Caso a caso: que gana, que rompe y que no se midio. */
export interface Comparison {
  readonly gained: readonly string[];
  readonly regressed: readonly string[];
  readonly unchanged: readonly string[];
  readonly missing: readonly string[];
  readonly extra: readonly string[];
}

/**
 * Un caso repetido en el mismo informe es un fallo de medicion, no un dato: si
 * se queda el ultimo, un caso que falla puede quedar tapado por uno que pasa.
 */
function byCase(report: EvalReport): Map<string, CaseOutcome> {
  const outcomes = new Map<string, CaseOutcome>();
  for (const outcome of report.outcomes) {
    if (outcomes.has(outcome.caseId)) {
      throw new Error(`caso repetido en ${report.version}: ${outcome.caseId}`);
    }
    outcomes.set(outcome.caseId, outcome);
  }
  return outcomes;
}

/** Suma de una pasada: casos, aciertos y gasto real. */
export function summarize(report: EvalReport): Usage {
  const outcomes = [...byCase(report).values()];
  const passed = outcomes.filter((outcome) => outcome.passed).length;
  return {
    cases: outcomes.length,
    passed,
    failed: outcomes.length - passed,
    tokens: outcomes.reduce((total, outcome) => total + outcome.tokens, 0),
    costMicros: outcomes.reduce((total, outcome) => total + outcome.costMicros, 0),
  };
}

/** Compara dos versiones sobre los mismos casos, uno a uno. */
export function compare(champion: EvalReport, challenger: EvalReport): Comparison {
  const before = byCase(champion);
  const after = byCase(challenger);
  const gained: string[] = [];
  const regressed: string[] = [];
  const unchanged: string[] = [];
  const missing: string[] = [];
  const extra: string[] = [];

  for (const [caseId, outcome] of before) {
    const candidate = after.get(caseId);
    if (candidate === undefined) {
      missing.push(caseId);
    } else if (candidate.passed && !outcome.passed) {
      gained.push(caseId);
    } else if (!candidate.passed && outcome.passed) {
      regressed.push(caseId);
    } else {
      unchanged.push(caseId);
    }
  }
  for (const caseId of after.keys()) {
    if (!before.has(caseId)) extra.push(caseId);
  }

  return { gained, regressed, unchanged, missing, extra };
}

export interface Decision {
  readonly outcome: "waiting_approval" | "rejected";
  readonly championVersion: string;
  readonly challengerVersion: string;
  readonly reasons: readonly string[];
  readonly comparison: Comparison;
  readonly usage: { readonly champion: Usage; readonly challenger: Usage };
}

/**
 * La puerta: una version solo pasa si no rompe nada de lo que ya pasaba, no
 * deja casos sin medir, cabe en el presupuesto y mejora algo. Aun asi no se
 * despliega: queda esperando a una persona.
 */
export function gate(champion: EvalReport, challenger: EvalReport, budget: Budget): Decision {
  const comparison = compare(champion, challenger);
  const usage = { champion: summarize(champion), challenger: summarize(challenger) };
  const reasons: string[] = [];

  const decide = (outcome: Decision["outcome"]): Decision => ({
    outcome,
    championVersion: champion.version,
    challengerVersion: challenger.version,
    reasons,
    comparison,
    usage,
  });
  const reject = (reason: string): Decision => {
    reasons.push(reason);
    return decide("rejected");
  };

  if (challenger.version === champion.version) {
    return reject(`«${challenger.version}» no compite consigo misma`);
  }
  if (comparison.missing.length > 0) {
    return reject(
      `sin medir no es mejorar: la campeona pasaba ${comparison.missing.join(", ")} y la retadora no lo midio`,
    );
  }
  if (comparison.regressed.length > 0) {
    return reject(`rompe lo que ya funcionaba: ${comparison.regressed.join(", ")}`);
  }
  if (usage.challenger.tokens > budget.maxTokensPerRun) {
    return reject(
      `gasta ${usage.challenger.tokens} tokens por pasada, por encima del techo ${budget.maxTokensPerRun}`,
    );
  }
  if (usage.challenger.costMicros > budget.maxCostMicrosPerRun) {
    return reject(
      `una pasada cuesta ${usage.challenger.costMicros} micro, por encima del techo ${budget.maxCostMicrosPerRun}`,
    );
  }
  const spent = budget.spentMicrosToday + usage.challenger.costMicros;
  if (spent > budget.maxCostMicrosPerDay) {
    return reject(
      `el dia lleva ${spent} micro con este intento, por encima del techo ${budget.maxCostMicrosPerDay}`,
    );
  }

  if (comparison.gained.length > 0) {
    reasons.push(`recupera ${comparison.gained.length} caso(s): ${comparison.gained.join(", ")}`);
  } else {
    const saved = usage.champion.costMicros - usage.challenger.costMicros;
    if (saved <= 0) {
      return reject(
        `no mejora nada: mismas respuestas y ${usage.challenger.costMicros} micro frente a ${usage.champion.costMicros}`,
      );
    }
    reasons.push(`misma calidad, ${saved} micro menos por pasada`);
  }

  reasons.push("no se despliega sola: pasa a la puerta humana");
  return decide("waiting_approval");
}

/** Quien aprueba y por que; sin las dos cosas no hay aprobacion. */
export interface Approval {
  readonly actorId: string;
  readonly reason: string;
  readonly at: Date;
}

/** El registro que deja una aprobacion, con la version a la que se vuelve. */
export interface Promotion {
  readonly version: string;
  readonly previous: string;
  readonly decision: Decision;
  readonly approval: Approval;
}

/** Aprueba una decision que paso la puerta; lo rechazado no se aprueba. */
export function approve(decision: Decision, approval: Approval): Promotion {
  if (decision.outcome !== "waiting_approval") {
    throw new Error(`no se aprueba lo que no paso la puerta: ${decision.outcome}`);
  }
  if (approval.actorId.trim().length === 0) {
    throw new Error("una aprobacion sin quien no es una aprobacion");
  }
  if (approval.reason.trim().length < 10) {
    throw new Error("una aprobacion sin motivo no es una aprobacion");
  }
  return {
    version: decision.challengerVersion,
    previous: decision.championVersion,
    decision,
    approval,
  };
}

/** Volver atras no es una idea: es la version que la aprobacion dejo apuntada. */
export function revert(promotion: Promotion): string {
  return promotion.previous;
}
