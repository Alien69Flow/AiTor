/**
 * Job del bucle de automejora: mide un juego de casos y pasa la puerta.
 *
 * Este es el llamador real de `runSelfImprovementPass`, no un test ni una
 * sonda: motor de workflows con auditoria, medicion obligatoria y `gate`, con
 * un juego de casos fijo y una medicion que se calcula de las respuestas
 * compuestas de verdad. El informe no se escribe a mano en ningun sitio.
 *
 * Lo lanza `.github/workflows/agents-improvement.yml`, a diario y a mano. El
 * job programado no lleva aprobador, asi que la pasada se queda en
 * `waiting_approval`: aprobar es un acto humano, y se hace poniendo
 * `AGENT_APPROVER_ID`, `AGENT_APPROVER_CHANNEL` y `AGENT_APPROVAL_REASON` al
 * ejecutar el script desde una terminal.
 *
 * Fallo cerrado: si alguna vez sale `promoted` sin aprobador configurado, el
 * job termina con 1. Eso no puede pasar sin un fallo, y un fallo no es verde.
 *
 * Codigos: 0 la pasada espera a una persona, o la aprobo una persona · 1 la
 * pasada se rechazo o el motor no completo · 2 no se pudo medir.
 */
import { writeFileSync } from "node:fs";
import { ToolRegistry } from "../backend/agents/runtime/toolRegistry.ts";
import type { ToolDefinition } from "../backend/agents/runtime/toolRegistry.ts";
import type { Planner, ToolResult, WorkflowPlan } from "../backend/agents/runtime/types.ts";
import { runSelfImprovementPass } from "../src/agents/self-improvement-run.ts";
import type { CaseOutcome, EvalCase, EvalReport } from "../src/agents/self-improvement";

const TOOL_NAME = "agentes.medir";

/** La campeona cita solo el titulo; la retadora cita el pasaje entero. */
const CHAMPION = "v1";
const CHALLENGER = "v2";

/** Gasto de la medicion, en micro: el mismo orden que `Budget`. */
const MICROS_PER_TOKEN = 3;
const CHARS_PER_TOKEN = 4;

interface Doc {
  readonly title: string;
  readonly text: string;
}

/**
 * El corpus que se mide: las reglas de la propia puerta, en una frase cada una.
 *
 * Cada caso espera una frase que esta en el texto y no en el titulo, que es la
 * unica diferencia entre las dos versiones que se comparan.
 */
const CORPUS: readonly Doc[] = [
  {
    title: "Caso sin medir",
    text: "Si la campeona pasaba un caso y la retadora no lo midio, la pasada se rechaza: sin medir no es mejorar.",
  },
  {
    title: "Caso que se rompe",
    text: "Un caso que se rompe rechaza la pasada aunque se ganen otros cinco: no se cambia lo que funcionaba.",
  },
  {
    title: "Techos de una pasada",
    text: "Los techos son por pasada de tokens, por pasada de gasto y por dia UTC, sumando lo que ya se gasto hoy.",
  },
  {
    title: "Que cuenta como mejora",
    text: "Una mejora es un caso que pasa y antes no, o el mismo resultado con menos gasto.",
  },
  {
    title: "La puerta humana",
    text: "Con mejora y presupuesto la pasada no despliega: queda esperando a una persona.",
  },
  {
    title: "Aprobacion con motivo",
    text: "Aprobar exige quien y un motivo de al menos diez caracteres.",
  },
  {
    title: "Volver atras",
    text: "Revertir devuelve la version que la aprobacion dejo apuntada.",
  },
];

/** El juego de casos: la pregunta que se hace y la frase que la respuesta cita. */
const CASES: readonly EvalCase[] = [
  {
    id: "sin-medir",
    question: "campeona pasaba un caso y la retadora no lo midio",
    expects: "sin medir no es mejorar",
  },
  {
    id: "regresion",
    question: "un caso se rompe aunque se ganen otros",
    expects: "no se cambia lo que funcionaba",
  },
  {
    id: "techos",
    question: "techos por pasada de tokens y de gasto por dia",
    expects: "sumando lo que ya se gasto hoy",
  },
  {
    id: "mejora",
    question: "que cuenta como mejora, un caso que pasa y antes no",
    expects: "el mismo resultado con menos gasto",
  },
  {
    id: "humana",
    question: "con mejora y presupuesto la pasada no despliega",
    expects: "queda esperando a una persona",
  },
  {
    id: "aprobacion",
    question: "aprobar exige quien y un motivo de diez caracteres",
    expects: "al menos diez caracteres",
  },
  {
    id: "revertir",
    question: "revertir devuelve la version que quedo apuntada",
    expects: "la aprobacion dejo apuntada",
  },
];

/** Palabras de una frase, sin mayusculas, sin acentos y sin letras sueltas. */
const words = (text: string): string[] =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1);

/** El documento con mas palabras en comun con la pregunta; empate, el primero. */
const retrieve = (question: string): Doc => {
  const asked = new Set(words(question));
  const first = CORPUS[0];
  if (first === undefined) throw new Error("el corpus esta vacio");
  let best: Doc = first;
  let bestScore = -1;
  for (const doc of CORPUS) {
    const known = new Set(words(`${doc.title} ${doc.text}`));
    let score = 0;
    for (const word of asked) {
      if (known.has(word)) score += 1;
    }
    if (score > bestScore) {
      best = doc;
      bestScore = score;
    }
  }
  return best;
};

const answerFor = (doc: Doc, variant: string): string =>
  variant === CHAMPION ? doc.title : `${doc.title}. ${doc.text}`;

const tokensOf = (text: string): number => Math.max(1, Math.ceil(text.length / CHARS_PER_TOKEN));

/** Mide una version respondiendo de verdad cada caso del juego. */
const measureVariant = (variant: string): EvalReport => ({
  version: variant,
  outcomes: CASES.map((evalCase): CaseOutcome => {
    const answer = answerFor(retrieve(evalCase.question), variant);
    const tokens = tokensOf(answer);
    return {
      caseId: evalCase.id,
      passed: answer.includes(evalCase.expects),
      tokens,
      costMicros: tokens * MICROS_PER_TOKEN,
    };
  }),
});

interface Measurement {
  readonly version: string;
  readonly outcomes: readonly CaseOutcome[];
}

const isOutcome = (value: unknown): value is CaseOutcome => {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.caseId === "string" &&
    typeof candidate.passed === "boolean" &&
    typeof candidate.tokens === "number" &&
    typeof candidate.costMicros === "number"
  );
};

const isMeasurement = (value: unknown): value is Measurement => {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.version !== "string" || !Array.isArray(candidate.outcomes)) return false;
  const outcomes: unknown[] = candidate.outcomes;
  return outcomes.every(isOutcome);
};

const tool: ToolDefinition<string> = {
  name: TOOL_NAME,
  description: "mide el juego de casos de la version que recibe",
  risk: "low",
  requiresApproval: false,
  timeoutMs: 5_000,
  validate: (input: unknown): input is string =>
    typeof input === "string" && (input === CHAMPION || input === CHALLENGER),
  execute: async (variant) => JSON.stringify(measureVariant(variant)),
};

const planner: Planner = {
  async plan(task: string): Promise<WorkflowPlan> {
    return {
      goal: task,
      steps: [
        {
          id: "medir-retadora",
          description: "mide la retadora sobre el juego de casos",
          tool: {
            name: TOOL_NAME,
            input: CHALLENGER,
            reason: "medir antes de comparar",
            risk: "low",
          },
        },
      ],
      risks: [],
      requiresApproval: false,
    };
  },
};

/** La medicion de la pasada sale de lo que devolvio el motor, no de fuera. */
const measurementFrom = (outputs: readonly ToolResult[]): EvalReport => {
  const last = outputs[outputs.length - 1];
  if (last === undefined || !last.ok || typeof last.output !== "string") {
    throw new Error("la pasada no devolvio una medicion");
  }
  const parsed: unknown = JSON.parse(last.output);
  if (!isMeasurement(parsed)) throw new Error("la medicion no tiene la forma esperada");
  return { version: parsed.version, outcomes: parsed.outcomes };
};

const envNumber = (name: string, fallback: number): number => {
  const raw = (process.env[name] ?? "").trim();
  if (raw.length === 0) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
};

const flagValue = (name: string): string | null => {
  const index = process.argv.indexOf(name);
  const value = index === -1 ? undefined : process.argv[index + 1];
  return value === undefined || value.startsWith("--") ? null : value;
};

const countPassed = (report: EvalReport): number =>
  report.outcomes.filter((outcome) => outcome.passed).length;

async function main(): Promise<number> {
  const jsonOut = flagValue("--json-out");
  const tools = new ToolRegistry();
  tools.register(tool);

  const champion = measureVariant(CHAMPION);
  const result = await runSelfImprovementPass({
    task: "medir la retadora sobre el juego de casos de la puerta",
    actorId: (process.env.AGENT_PASS_ACTOR ?? "").trim() || "job.agents-improvement",
    champion,
    budget: {
      maxTokensPerRun: envNumber("AGENT_MAX_TOKENS_PER_RUN", 60_000),
      maxCostMicrosPerRun: envNumber("AGENT_MAX_COST_MICROS_PER_RUN", 20_000),
      maxCostMicrosPerDay: envNumber("AGENT_MAX_COST_MICROS_PER_DAY", 200_000),
      spentMicrosToday: envNumber("AGENT_SPENT_MICROS_TODAY", 0),
    },
    planner,
    tools,
    env: process.env,
    measure: measurementFrom,
    maxSteps: 3,
  });

  const challenger = result.decision?.usage.challenger;
  const gained = result.decision?.comparison.gained ?? [];
  const regressed = result.decision?.comparison.regressed ?? [];
  const missing = result.decision?.comparison.missing ?? [];

  console.log("job de la puerta de automejora");
  console.log(`casos     : ${CASES.length}`);
  console.log(`campeona  : ${CHAMPION}, ${countPassed(champion)} de ${CASES.length} pasan`);
  console.log(
    `retadora  : ${CHALLENGER}, ${
      challenger === undefined ? "sin medir" : `${challenger.passed} de ${challenger.cases} pasan`
    } (medida por el motor)`,
  );
  console.log(
    `motor     : ${result.workflow.status}, ${result.workflow.completedSteps} paso(s), ${result.audit.length} evento(s) de audit`,
  );
  console.log(
    `aprobador : ${
      result.approver === null
        ? "sin configurar (fallo cerrado)"
        : `${result.approver.actorId} en ${result.approver.channel}`
    }`,
  );
  console.log(`decision  : ${result.status}`);
  if (gained.length > 0) console.log(`gana      : ${gained.join(", ")}`);
  if (regressed.length > 0) console.log(`rompe     : ${regressed.join(", ")}`);
  if (missing.length > 0) console.log(`sin medir : ${missing.join(", ")}`);
  for (const reason of result.reasons) console.log(`motivo    : ${reason}`);

  if (jsonOut !== null) {
    writeFileSync(
      jsonOut,
      JSON.stringify(
        {
          status: result.status,
          reasons: result.reasons,
          approver: result.approver,
          workflow: {
            runId: result.workflow.runId,
            status: result.workflow.status,
            completedSteps: result.workflow.completedSteps,
            error: result.workflow.error ?? null,
          },
          cases: CASES.map((evalCase) => ({
            id: evalCase.id,
            expects: evalCase.expects,
            championPassed: champion.outcomes.some(
              (outcome) => outcome.caseId === evalCase.id && outcome.passed,
            ),
          })),
          decision:
            result.decision === null
              ? null
              : {
                  outcome: result.decision.outcome,
                  gained: result.decision.comparison.gained,
                  regressed: result.decision.comparison.regressed,
                  missing: result.decision.comparison.missing,
                  usage: result.decision.usage,
                },
          auditEvents: result.audit.length,
        },
        null,
        2,
      ),
      "utf8",
    );
    console.log(`informe   : ${jsonOut}`);
  }

  if (result.workflow.status !== "completed") {
    console.error(`el motor no completo la pasada: ${result.workflow.error ?? result.workflow.status}`);
    return 1;
  }
  if (result.status === "promoted") {
    if (result.approver === null) {
      console.error("la pasada se promovio sin aprobador: eso no puede pasar");
      return 1;
    }
    console.log(`fin: aprobada por ${result.approver.actorId} en ${result.approver.channel}.`);
    return 0;
  }
  if (result.status === "waiting_approval") {
    console.log("fin: la pasada espera a una persona, que es donde tiene que quedarse.");
    return 0;
  }
  console.error("fin: la pasada se rechazo; no hay mejora medida que valga.");
  return 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(`no se pudo medir: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
}
