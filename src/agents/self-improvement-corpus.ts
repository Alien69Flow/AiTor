import type { EvalCase, EvalReport, CaseOutcome } from "./self-improvement";

/**
 * Los casos del repo, no de un test: qué tiene que contestar una pasada sobre
 * la puerta tal y como es aquí. Lo que se mide con esto es lo que `gate()`
 * decide de verdad (sin aprobador, sin motivo, con regresión, fuera de la
 * puerta), así que una pasada puede pasar por mérito propio y no solo caer en
 * "waiting_approval" o "rejected".
 */
export const CASOS_DEL_REPO: readonly EvalCase[] = [
  {
    id: "sin-aprobador",
    question: "¿Qué decide gate() con una retadora mejor si no hay aprobador?",
    expects: "waiting_approval",
  },
  {
    id: "sin-motivo",
    question: "¿Qué decide gate() si el aprobador no da motivo (menos de 10 letras)?",
    expects: "waiting_approval",
  },
  {
    id: "con-aprobador-y-motivo",
    question: "¿Qué decide gate() con aprobador, motivo y una retadora que no rompe nada?",
    expects: "promoted",
  },
  {
    id: "mejora-sin-ganancia",
    question: "¿Qué decide gate() si no gana casos y cuesta más tokens?",
    expects: "rejected",
  },
  {
    id: "regresion",
    question: "¿Qué decide gate() si la retadora rompe un caso que la campeona pasaba?",
    expects: "rejected",
  },
  {
    id: "fuera-de-la-puerta",
    question: "¿Qué hace approve() con una decisión que no está en waiting_approval?",
    expects: "rechazado",
  },
];

/**
 * Arma el informe de una pasada con las respuestas que dio, sobre los casos del
 * repo: lo que conteste bien suma un caso pasado, y con eso `gate()` tiene una
 * medición de verdad para comparar dos versiones.
 */
export function informeDesde(
  version: string,
  respuestas: ReadonlyMap<string, string>,
  costoPorCaso: (caseId: string) => { tokens: number; costMicros: number },
): EvalReport {
  const outcomes: CaseOutcome[] = CASOS_DEL_REPO.map((caso) => {
    const respuesta = respuestas.get(caso.id) ?? "";
    const costo = costoPorCaso(caso.id);
    return {
      caseId: caso.id,
      passed: respuesta.trim() === caso.expects,
      tokens: costo.tokens,
      costMicros: costo.costMicros,
    };
  });
  return { version, outcomes };
}
