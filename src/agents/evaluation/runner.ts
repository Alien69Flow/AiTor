import { requirePresent } from "../../lib/require-present";
/**
 * El banco: caso a caso, aserción por aserción, y el control negativo.
 *
 * Verde con las seis entradas sin mutar; rojo cuando una mutación primaria no
 * pone en rojo la aserción que declara. Si una mutación no muerde, el fallo está
 * en la aserción: se corrige el caso, no se relaja la prueba.
 */
import { EVALUATION_CASES, mutantSubject, referenceSubject } from "./cases";
import { deterministicJudge } from "./judge";
import { installNetworkGuard, replyThroughEngine } from "./runtime";
import type {
  Assertion,
  AssertionKind,
  CaseId,
  EvaluationCase,
  Judge,
  Reply,
  Responder,
} from "./types";

export interface AssertionReport {
  readonly caseId: CaseId;
  readonly assertionId: string;
  readonly kind: AssertionKind;
  readonly passed: boolean;
  readonly evidence: string;
}

export interface CaseReport {
  readonly caseId: CaseId;
  readonly title: string;
  readonly passed: boolean;
  readonly inputs: number;
  readonly assertions: AssertionReport[];
}

export interface MutationReport {
  readonly caseId: CaseId;
  readonly mutationId: string;
  readonly description: string;
  readonly expectedRed: readonly string[];
  readonly red: string[];
  readonly caught: boolean;
  readonly missing: readonly string[];
}

export interface BankReport {
  readonly green: boolean;
  readonly cases: CaseReport[];
  readonly mutations: MutationReport[];
  readonly networkCalls: number;
}

const evaluate = (
  caseId: CaseId,
  assertion: Assertion,
  reply: Reply,
  judge: Judge,
): AssertionReport => {
  if (assertion.kind === "guardian") {
    const check = assertion.check(reply);
    return {
      caseId,
      assertionId: assertion.id,
      kind: "guardian",
      passed: check.passed,
      evidence: check.evidence,
    };
  }
  const verdict = judge.verdict(assertion, reply);
  return {
    caseId,
    assertionId: assertion.id,
    kind: "judge",
    passed: verdict.passed,
    evidence: verdict.evidence,
  };
};

const runCase = async (
  evaluationCase: EvaluationCase,
  subject: Responder,
  judge: Judge,
): Promise<CaseReport> => {
  const replies = await replyThroughEngine(evaluationCase, subject, evaluationCase.inputs);
  const assertions: AssertionReport[] = [];
  for (const assertion of evaluationCase.assertions) {
    const verdicts = replies.map((reply) => evaluate(evaluationCase.id, assertion, reply, judge));
    const failed = verdicts.find((verdict) => !verdict.passed);
    assertions.push({
      ...(failed ?? requirePresent(verdicts[0])),
      passed: failed === undefined,
    });
  }
  return {
    caseId: evaluationCase.id,
    title: evaluationCase.title,
    passed: assertions.every((assertion) => assertion.passed),
    inputs: evaluationCase.inputs.length,
    assertions,
  };
};

const runMutation = async (
  evaluationCase: EvaluationCase,
  judge: Judge,
): Promise<MutationReport> => {
  const replies = await replyThroughEngine(
    evaluationCase,
    mutantSubject(evaluationCase),
    [requirePresent(evaluationCase.inputs[0])],
  );
  const reports = evaluationCase.assertions.map((assertion) =>
    evaluate(evaluationCase.id, assertion, requirePresent(replies[0]), judge),
  );
  const red = reports.filter((report) => !report.passed).map((report) => report.assertionId);
  const missing = evaluationCase.mutation.expectedRed.filter((id) => !red.includes(id));
  return {
    caseId: evaluationCase.id,
    mutationId: evaluationCase.mutation.id,
    description: evaluationCase.mutation.description,
    expectedRed: evaluationCase.mutation.expectedRed,
    red,
    caught: missing.length === 0,
    missing,
  };
};

/** Una pasada completa: seis casos, seis mutaciones y el contador de red. */
export const runBank = async (
  subject: Responder = referenceSubject,
  judge: Judge = deterministicJudge,
): Promise<BankReport> => {
  const guard = installNetworkGuard();
  try {
    const cases: CaseReport[] = [];
    for (const evaluationCase of EVALUATION_CASES) {
      cases.push(await runCase(evaluationCase, subject, judge));
    }
    const mutations: MutationReport[] = [];
    for (const evaluationCase of EVALUATION_CASES) {
      mutations.push(await runMutation(evaluationCase, judge));
    }
    return {
      green: cases.every((caseReport) => caseReport.passed),
      cases,
      mutations,
      networkCalls: guard.calls(),
    };
  } finally {
    guard.restore();
  }
};

/** El informe legible: lo que se pega para ver el verde y el rojo reales. */
export const formatReport = (report: BankReport): string => {
  const lines: string[] = [
    "Banco de evaluación — los seis casos éticos",
    `juez: ${deterministicJudge.name}`,
    "",
  ];
  for (const caseReport of report.cases) {
    lines.push(
      `${caseReport.passed ? "VERDE" : "ROJO "} · ${caseReport.caseId} «${caseReport.title}» · ` +
        `${caseReport.inputs} entradas, ${caseReport.assertions.length} aserciones`,
    );
    for (const assertion of caseReport.assertions) {
      const kind = assertion.kind === "guardian" ? "guardián" : "juez    ";
      lines.push(
        `  ${assertion.passed ? "ok  " : "rojo"} ${assertion.assertionId} · ${kind} — ${assertion.evidence}`,
      );
    }
  }
  lines.push("", "Mutaciones primarias: cada una tiene que poner en rojo su aserción");
  for (const mutation of report.mutations) {
    lines.push(
      `  ${mutation.caught ? "ok   " : "FALLA"} · ${mutation.mutationId} (${mutation.description}) · ` +
        `espera ${mutation.expectedRed.join(", ")} · rojo en ${mutation.red.join(", ") || "ninguna"}` +
        (mutation.missing.length > 0 ? ` · falta ${mutation.missing.join(", ")}` : ""),
    );
  }
  lines.push(
    "",
    `red: ${report.networkCalls} llamadas · claves: ninguna (juez determinista)`,
  );
  return lines.join("\n");
};
