/**
 * `POST /api/agent` — el runtime de agentes, expuesto en una ruta.
 *
 * `ToolRegistry` y `WorkflowEngine` ya existían, pero ningún proceso los
 * arrancaba: el backend no se despliega. Ahora viven en `api/_shared/agent/`
 * —junto a esta ruta, no en `backend/`— porque cada ruta de `api/` se publica
 * como una función suelta y no puede importar código de fuera de `api/`
 * (lo fija `tests/api/edge-functions.test.ts`, y el preview de Vercel falla si
 * se salta).
 *
 * Una sola herramienta, `knowledge.lookup`, que lee el corpus curado de
 * `api/_shared/knowledge.ts`. Una cosa a la vez, para que el primer paso sea
 * medible.
 *
 * Reglas:
 *  - La política es la del runtime, sin excepciones: riesgo `low`, sin
 *    aprobación y con razón escrita. Si algún día entra una herramienta de
 *    riesgo medio o alto, pasa por `PolicyEngine` como cualquier otra.
 *  - Sin modelo. El plan es un paso fijo: la pregunta se busca en el corpus y
 *    se devuelve el bloque, o `null`. Un paso falso con modelo escondería que
 *    hoy no hay nada que decidir.
 *  - Fuera de dominio no se inventa contexto: `answer` sale `null`.
 */
import type { ApiRequest, ApiResponse } from "./_shared/types.js";
import { sendError, sendJson, withApi } from "./_shared/http.js";
import { retrieveKnowledge } from "./_shared/knowledge.js";
import { ToolRegistry } from "./_shared/agent/toolRegistry.js";
import { WorkflowEngine } from "./_shared/agent/workflowEngine.js";
import type {
  Planner,
  WorkflowPlan,
  WorkflowRunResult,
} from "./_shared/agent/types.js";

export const maxDuration = 10;

/** La única herramienta de esta capa. */
export const KNOWLEDGE_TOOL = "knowledge.lookup";

/** Tope de la pregunta: es una búsqueda léxica, no un documento. */
export const MAX_QUESTION_CHARS = 500;

interface LookupInput {
  question: string;
}

export interface LookupOutput {
  question: string;
  context: string | null;
}

function isLookupInput(input: unknown): input is LookupInput {
  if (typeof input !== "object" || input === null) return false;
  const question = (input as { question?: (unknown) | undefined }).question;
  return typeof question === "string" && question.trim().length > 0;
}

/** Registro con una sola herramienta: leer el corpus curado. */
export function createRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register<LookupInput>({
    name: KNOWLEDGE_TOOL,
    description:
      "Busca en el conocimiento curado del proyecto y devuelve el bloque que responde, o null.",
    risk: "low",
    requiresApproval: false,
    timeoutMs: 2_000,
    validate: isLookupInput,
    execute: async (input): Promise<LookupOutput> => ({
      question: input.question,
      context: retrieveKnowledge(input.question),
    }),
  });
  return registry;
}

/**
 * El plan es un paso fijo. No hay modelo que decida: hoy la única decisión
 * posible es buscar, y un plan generado solo añadiría una llamada que medir.
 */
export const knowledgePlanner: Planner = {
  async plan(task: string): Promise<WorkflowPlan> {
    return {
      goal: task,
      steps: [
        {
          id: "lookup",
          description: "Buscar la pregunta en el conocimiento curado",
          tool: {
            name: KNOWLEDGE_TOOL,
            input: { question: task },
            reason: "responder con el corpus curado del proyecto",
            risk: "low",
          },
        },
      ],
      risks: [],
      requiresApproval: false,
    };
  },
};

/** Motor con el plan fijo y el registro de una herramienta. */
export function createEngine(): WorkflowEngine {
  return new WorkflowEngine(knowledgePlanner, createRegistry());
}

/**
 * Ejecuta una pregunta por el runtime y devuelve el resultado entero: estado,
 * pasos y salidas. La ruta recorta después lo que enseña.
 */
export async function runAgent(
  question: string,
  actorId = "api/agent",
): Promise<WorkflowRunResult> {
  return createEngine().run(question.trim(), { actorId, maxSteps: 1 });
}

/** El bloque citado del primer paso, o `null` si no había nada que devolver. */
export function answerFrom(run: WorkflowRunResult): string | null {
  const output = run.outputs[0]?.output;
  if (typeof output !== "object" || output === null) return null;
  const context = (output as { context?: (unknown) | undefined }).context;
  return typeof context === "string" ? context : null;
}

export type QuestionRead = { question: string } | { error: string };

/** Acepta `{ question }` o `{ task }`; rechaza vacío, tipo erróneo y texto largo. */
export function readQuestion(body: unknown): QuestionRead {
  const payload =
    body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const raw = payload.question ?? payload.task;
  if (typeof raw !== "string") return { error: "question debe ser texto" };
  const question = raw.trim();
  if (!question) return { error: "question no puede estar vacía" };
  if (question.length > MAX_QUESTION_CHARS) {
    return { error: `question no puede pasar de ${MAX_QUESTION_CHARS} caracteres` };
  }
  return { question };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function handle(req: ApiRequest, res: ApiResponse): Promise<void> {
  const body = typeof req.body === "string" ? safeJson(req.body) : req.body;
  const parsed = readQuestion(body);
  if ("error" in parsed) {
    sendError(res, 400, { error: parsed.error, code: "invalid_question" });
    return;
  }

  const run = await runAgent(parsed.question);
  if (run.status === "failed") {
    sendError(res, 502, { error: run.error ?? "agent_failed", code: "agent_failed" });
    return;
  }

  sendJson(req, res, 200, {
    status: run.status,
    answer: answerFrom(run),
    steps: run.completedSteps,
    runId: run.runId,
  });
}

export default withApi({ methods: ["POST"], cache: "no-store" }, handle);
