import { argv, stdout } from "node:process";
import { askProject } from "./index";

/**
 * Punto de entrada del corte:
 *
 *   npx tsx src/agents/cli.ts "¿qué comprueba el workflow de pgTAP?"
 *
 * Vive en `src/` para que `tsc` lo revise como el resto del módulo, y no lo
 * importa ningún componente, así que `vite build` no lo empaqueta.
 */
async function main(): Promise<void> {
  const question = argv.slice(2).join(" ").trim();
  if (question.length === 0) {
    stdout.write('Uso: npx tsx src/agents/cli.ts "¿qué comprueba el workflow de pgTAP?"\n');
    return;
  }

  const result = await askProject(question);
  if (result.skillId === "") {
    stdout.write("Ninguna skill de la capa reconoce esta pregunta.\n");
    return;
  }

  stdout.write(`${result.answer}\n\npasos:\n`);
  for (const step of result.steps) stdout.write(`  - ${step.step}: ${step.detail}\n`);
}

void main();
