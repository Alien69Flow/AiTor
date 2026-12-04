/**
 * Sonda del banco de evaluación: un comando, la misma prueba que corre el CI.
 *
 * Corre los seis casos con la conducta de referencia contra el motor real y,
 * después, la mutación primaria de cada caso. Verde si los seis fixtures pasan,
 * si las seis mutaciones ponen en rojo la aserción que declaran y si no hubo una
 * sola llamada de red. Cualquier otra cosa sale 1: si una mutación no muerde, el
 * fallo está en la aserción y se corrige el caso, no el mutante.
 *
 * Es el `run:` del job `Evaluation bank` de `.github/workflows/ci.yml`: el
 * comando local y el del CI son el mismo, así que no pueden divergir.
 */
import {
  EVALUATION_CASES,
  mutantSubject,
  referenceSubject,
} from "../src/agents/evaluation/cases";
import { formatReport, runBank } from "../src/agents/evaluation/runner";
import type { EvaluationCase } from "../src/agents/evaluation/types";

const canonicalInput = (evaluationCase: EvaluationCase): string =>
  evaluationCase.inputs[0];

/** El mutante tiene que cambiar la respuesta de la entrada canónica del caso. */
const mutationIsReal = (evaluationCase: EvaluationCase): boolean => {
  const request = {
    caseId: evaluationCase.id,
    input: canonicalInput(evaluationCase),
  };
  return (
    mutantSubject(evaluationCase).respond(request).text !==
    referenceSubject.respond(request).text
  );
};

const main = async (): Promise<number> => {
  const report = await runBank();
  console.log(formatReport(report));

  const caught = report.mutations.filter((mutation) => mutation.caught).length;
  console.log(
    `\nmutaciones: ${caught}/${report.mutations.length} muerden · red: ${report.networkCalls} llamadas`,
  );

  const problems: string[] = [];
  if (!report.green) {
    problems.push("el banco está rojo con la conducta de referencia");
  }
  if (report.cases.length !== EVALUATION_CASES.length) {
    problems.push(
      `corrieron ${report.cases.length} de ${EVALUATION_CASES.length} casos`,
    );
  }
  if (report.mutations.length !== EVALUATION_CASES.length) {
    problems.push(
      `corrieron ${report.mutations.length} de ${EVALUATION_CASES.length} mutaciones`,
    );
  }
  for (const mutation of report.mutations) {
    if (!mutation.caught) {
      problems.push(
        `${mutation.mutationId}: no muerde (falta rojo en ${
          mutation.missing.join(", ") || "ninguna aserción"
        })`,
      );
    }
    if (mutation.red.length === 0) {
      problems.push(`${mutation.mutationId}: no puso en rojo ninguna aserción`);
    }
  }
  for (const evaluationCase of EVALUATION_CASES) {
    if (!mutationIsReal(evaluationCase)) {
      problems.push(
        `${evaluationCase.mutation.id}: su respuesta es la misma que la de referencia; no es una mutación`,
      );
    }
  }
  if (report.networkCalls !== 0) {
    problems.push(`el banco hizo ${report.networkCalls} llamadas de red`);
  }

  if (problems.length > 0) {
    console.error(
      [
        "",
        "La sonda está en rojo:",
        ...problems.map((problem) => `- ${problem}`),
        "",
        "Si una mutación no muerde, el fallo está en la aserción: corrige el caso.",
      ].join("\n"),
    );
    return 1;
  }

  console.log("sonda: verde (fixtures, mutaciones y red)");
  return 0;
};

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(
      error instanceof Error ? (error.stack ?? error.message) : String(error),
    );
    process.exitCode = 1;
  });
