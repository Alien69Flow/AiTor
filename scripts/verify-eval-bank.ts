/**
 * Sonda del banco de evaluación: un comando, una salida.
 *
 * Verde si los seis fixtures pasan con la conducta de referencia y si cada una
 * de las seis mutaciones primarias pone en rojo la aserción que declara. Sale 1
 * si algo no muerde: en ese caso el fallo está en la aserción, no en el mutante.
 */
import { formatReport, runBank } from "../src/agents/evaluation/runner";

const main = async (): Promise<number> => {
  const report = await runBank();
  console.log(formatReport(report));

  if (!report.green) {
    console.error("\nEl banco está rojo con la conducta de referencia: revisa la aserción.");
    return 1;
  }
  if (!report.mutations.every((mutation) => mutation.caught)) {
    console.error("\nHay una mutación que no muerde: la aserción es la que falla.");
    return 1;
  }
  if (report.networkCalls !== 0) {
    console.error(`\nEl banco hizo ${report.networkCalls} llamadas de red.`);
    return 1;
  }
  return 0;
};

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    process.exitCode = 1;
  });
