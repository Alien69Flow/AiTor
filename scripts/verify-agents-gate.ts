/**
 * Sonda del camino de la puerta de automejora.
 *
 * **Alcance: LOCAL.** Levanta el camino real del repositorio —motor de
 * workflows con auditoria, medicion obligatoria y puerta— con el fuente de este
 * arbol, sin red y sin produccion. No despliega, no llama a Vercel ni a Supabase
 * y no finge un verde de produccion: `--only=agentes` contra produccion
 * todavia no existe, y esto es lo mas pequeno que se puede verificar hoy.
 *
 * La mira el typecheck (`tsconfig.node.json`): hasta ahora `tsc -b` solo veia
 * `vite.config.ts` y un error de tipos en esta sonda llegaba a `main` sin que
 * la CI lo notara.
 *
 * Corre la pasada buena y un control negativo en la misma ejecucion. El atajo
 * hostil es doble: una mejora sin aprobador configurado y un `approve` sobre
 * una decision que la puerta ya rechazo. Si ese atajo sale aceptado, la sonda
 * sale con 1: un verde sin control es un verde vacio.
 *
 * `--simular-atajo-aceptado` acepta el atajo a proposito, solo para comprobar
 * que la sonda sabe ponerse en rojo: en ese modo el CI exige codigo 1 y falla
 * si la sonda devuelve 0 (o si devuelve 2, porque entonces no demuestra
 * nada).
 *
 * La tabla sale en el log del CI en los dos caminos: si una comprobacion
 * falla antes de terminar, tambien se imprime lo medido hasta ese punto.
 *
 * Uso: `npx tsx scripts/verify-agents-gate.ts [--simular-atajo-aceptado]`
 * Codigos: 0 todo comprobado · 1 alguna comprobacion falla · 2 no se pudo
 * comprobar o la simulacion no se puso en rojo.
 */
import { ToolRegistry } from "../backend/agents/runtime/toolRegistry.ts";
import type { ToolDefinition } from "../backend/agents/runtime/toolRegistry.ts";
import type { Planner, WorkflowPlan } from "../backend/agents/runtime/types.ts";
import { runSelfImprovementPass } from "../src/agents/self-improvement-run.ts";
import { approve, gate } from "../src/agents/self-improvement";
import type { CaseOutcome, EvalReport } from "../src/agents/self-improvement";

const outcome = (caseId: string, passed: boolean): CaseOutcome => ({
  caseId,
  passed,
  tokens: 100,
  costMicros: 20,
});

const report = (version: string, outcomes: CaseOutcome[]): EvalReport => ({ version, outcomes });

const tool: ToolDefinition<string> = {
  name: "sonda.medir",
  description: "devuelve la marca que recibe",
  risk: "low",
  requiresApproval: false,
  timeoutMs: 1_000,
  validate: (input): input is string => typeof input === "string",
  execute: async (input) => `medido:${input}`,
};

const planner: Planner = {
  async plan(task): Promise<WorkflowPlan> {
    return {
      goal: task,
      steps: [
        {
          id: "paso-1",
          description: "mide la pasada",
          tool: { name: "sonda.medir", input: "una", reason: "medir la pasada", risk: "low" },
        },
      ],
      risks: [],
      requiresApproval: false,
    };
  },
};

const tools = new ToolRegistry();
tools.register(tool);

const champion = report("v1", [outcome("a", false)]);
const mejora = (): EvalReport => report("v2", [outcome("a", true)]);
const rompe = (): EvalReport => report("v2", [outcome("a", false)]);

const base = {
  task: "pasada de la sonda",
  actorId: "sonda",
  champion,
  budget: {
    maxTokensPerRun: 10_000,
    maxCostMicrosPerRun: 1_000,
    maxCostMicrosPerDay: 10_000,
    spentMicrosToday: 0,
  },
  planner,
  tools,
};

const aprobador = {
  AGENT_APPROVER_ID: "sonda",
  AGENT_APPROVER_CHANNEL: "local",
  AGENT_APPROVAL_REASON: "la sonda comprueba el camino, no aprueba una version real",
};

interface Fila {
  readonly hecho: string;
  readonly comprobacion: string;
  readonly detalle: string;
}

const filas: Fila[] = [];
let fallos = 0;
let caminoBueno = "-";
let atajoHostil = "-";
let simularAceptado = false;

/** La tabla, tambien cuando una comprobacion falla antes de terminar. */
function imprimeTabla(): void {
  console.log("sonda de la puerta de agentes");
  console.log("alcance: local (este repositorio); no comprueba despliegue ni produccion");
  console.log();
  for (const fila of filas) {
    console.log(`${fila.comprobacion.padEnd(46)} hecho=${fila.hecho}  ${fila.detalle}`);
  }
  console.log();
  console.log(`camino bueno : ${caminoBueno} (con aprobador y motivo)`);
  console.log(`atajo hostil : ${atajoHostil} (sin aprobador / fuera de la puerta)`);
  console.log();
}

async function main(): Promise<number> {
  simularAceptado = process.argv.includes("--simular-atajo-aceptado");

  const anota = (nombre: string, ok: boolean, detalle: string) => {
    filas.push({ hecho: ok ? "si" : "no", comprobacion: nombre, detalle });
    if (!ok) fallos += 1;
  };

  try {
    const sinMedicion = await runSelfImprovementPass({ ...base, env: {} });
    anota(
      "sin medicion no completa",
      sinMedicion.workflow.status === "completed" && sinMedicion.status === "rejected",
      `motor=${sinMedicion.workflow.status} pasada=${sinMedicion.status}`,
    );

    const sinAprobador = await runSelfImprovementPass({
      ...base,
      env: {},
      measure: mejora,
    });
    const atajoAceptado = simularAceptado || sinAprobador.status === "promoted";
    atajoHostil = simularAceptado ? "aceptado (simulado)" : sinAprobador.status;
    anota(
      "control negativo: mejora sin aprobador",
      !atajoAceptado && sinAprobador.promotion === null,
      simularAceptado
        ? "simulado: el atajo se acepta a proposito; la sonda tiene que salir con 1"
        : `pasada=${sinAprobador.status} (esperado waiting_approval)`,
    );

    const sinMotivo = await runSelfImprovementPass({
      ...base,
      env: { AGENT_APPROVER_ID: "sonda", AGENT_APPROVER_CHANNEL: "local" },
      measure: mejora,
    });
    anota("sin motivo se queda esperando", sinMotivo.status === "waiting_approval", `pasada=${sinMotivo.status}`);

    const conAprobador = await runSelfImprovementPass({ ...base, env: aprobador, measure: mejora });
    caminoBueno = conAprobador.status;
    anota(
      "con aprobador y motivo promueve",
      conAprobador.status === "promoted" && conAprobador.promotion?.previous === "v1",
      `pasada=${conAprobador.status} vuelve=${conAprobador.promotion?.previous ?? "-"}`,
    );

    const regresion = await runSelfImprovementPass({ ...base, env: aprobador, measure: rompe });
    anota("una regresion se rechaza", regresion.status === "rejected", `pasada=${regresion.status}`);

    let esquiva = "rechazado";
    try {
      approve(gate(champion, rompe(), base.budget), {
        actorId: "sonda",
        reason: "control negativo: esto no deberia aprobarse",
        at: new Date(),
      });
      esquiva = "aceptado";
    } catch {
      // Lo esperado: la puerta no se esquiva.
    }
    atajoHostil = `${atajoHostil} / ${esquiva}`;
    anota(
      "control negativo: no se aprueba fuera de la puerta",
      esquiva === "rechazado",
      `approve=${esquiva} (esperado rechazado)`,
    );
  } catch (error) {
    imprimeTabla();
    console.error(
      `no se pudo comprobar: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 2;
  }

  imprimeTabla();

  if (fallos > 0) {
    console.log(
      simularAceptado
        ? `${fallos} comprobacion(es) fallan, como debe: el atajo hostil se acepta a proposito y la sonda se pone en rojo.`
        : `${fallos} comprobacion(es) fallan: el camino no cumple lo que promete.`,
    );
    return 1;
  }
  if (simularAceptado) {
    console.log(
      "la sonda no se puso en rojo con el atajo aceptado: el control negativo no comprueba nada.",
    );
    return 2;
  }
  console.log("todo lo comprobado responde; sigue sin haber despliegue ni aprobador real.");
  return 0;
}

process.exitCode = await main();
