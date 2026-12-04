/**
 * Sonda del camino de la puerta de automejora.
 *
 * **Alcance: LOCAL.** Levanta el camino real del repositorio —motor de
 * workflows con auditoria, medicion obligatoria y puerta— con el fuente de este
 * arbol, sin red y sin produccion. No despliega, no llama a Vercel ni a
 * Supabase, y no finge un verde de produccion: `--only=agentes` contra
 * produccion todavia no existe, y esto es lo mas pequeno que se puede verificar
 * hoy. Un rojo aqui es un fallo del camino, no un despliegue que falte.
 *
 * Uso: `npx tsx scripts/verify-agents-gate.ts`
 * Codigos: 0 todo comprobado · 1 alguna comprobacion falla · 2 no se pudo
 * comprobar.
 */
import { ToolRegistry } from "../backend/agents/runtime/toolRegistry.ts";
import type { ToolDefinition } from "../backend/agents/runtime/toolRegistry.ts";
import type { Planner, WorkflowPlan } from "../backend/agents/runtime/types.ts";
import { runSelfImprovementPass } from "../src/agents/self-improvement-run.ts";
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
const improves = (): EvalReport => report("v2", [outcome("a", true)]);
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

async function main(): Promise<number> {
  const filas: Array<{ hecho: string; comprobacion: string; detalle: string }> = [];
  let fallos = 0;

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

    const sinAprobador = await runSelfImprovementPass({ ...base, env: {}, measure: improves });
    anota(
      "una mejora no se autoaprueba",
      sinAprobador.status === "waiting_approval" && sinAprobador.promotion === null,
      `pasada=${sinAprobador.status}`,
    );

    const sinMotivo = await runSelfImprovementPass({
      ...base,
      env: { AGENT_APPROVER_ID: "sonda", AGENT_APPROVER_CHANNEL: "local" },
      measure: improves,
    });
    anota(
      "sin motivo se queda esperando",
      sinMotivo.status === "waiting_approval",
      `pasada=${sinMotivo.status}`,
    );

    const conAprobador = await runSelfImprovementPass({ ...base, env: aprobador, measure: improves });
    anota(
      "con aprobador y motivo promueve",
      conAprobador.status === "promoted" && conAprobador.promotion?.previous === "v1",
      `pasada=${conAprobador.status} vuelve=${conAprobador.promotion?.previous ?? "-"}`,
    );

    const regresion = await runSelfImprovementPass({ ...base, env: aprobador, measure: rompe });
    anota(
      "una regresion se rechaza",
      regresion.status === "rejected",
      `pasada=${regresion.status}`,
    );
  } catch (error) {
    console.error(`no se pudo comprobar: ${error instanceof Error ? error.message : error}`);
    return 2;
  }

  console.log("sonda de la puerta de agentes");
  console.log("alcance: local (este repositorio); no comprueba despliegue ni produccion");
  console.log();
  for (const fila of filas) {
    console.log(`${fila.comprobacion.padEnd(34)} hecho=${fila.hecho}  ${fila.detalle}`);
  }
  console.log();
  if (fallos > 0) {
    console.log(`${fallos} comprobacion(es) fallan: el camino no cumple lo que promete.`);
    return 1;
  }
  console.log("todo lo comprobado responde; sigue sin haber despliegue ni aprobador real.");
  return 0;
}

process.exitCode = await main();
