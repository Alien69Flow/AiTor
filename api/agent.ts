/**
 * `POST /api/agent` — primer sitio donde el runtime de `backend/agents/`
 * ejecuta en producción.
 *
 * Orden del ciclo:
 *  1. Carga `.agents/skills/*.md` y comprueba que las herramientas que declaran
 *     existen en el registro (si no, 500 con el hueco exacto).
 *  2. Construye el plan: o lo inyecta quien llama (`options.planner`, es lo que
 *     usan las pruebas) o se lo pide al modelo con el planner por defecto.
 *  3. Lo ejecuta con `WorkflowEngine`: política → herramienta → auditoría.
 *  4. Devuelve el resultado y la auditoría, con la duración de cada paso.
 *
 * El motor se importa desde `api/_shared/agentRuntime/`: una ruta de `api/` no
 * puede importar código de fuera de `api/` (lo fija
 * `tests/api/edge-functions.test.ts`) y la función de Vercel se empaqueta con
 * lo que cuelga de `api/`. `backend/agents/runtime/*` reexporta el mismo motor.
 *
 * Sin `GEMINI_API_KEY` (o `GOOGLE_API_KEY`) responde 503
 * `model_key_missing`: no inventa un plan. El despliegue no necesita ninguna
 * credencial nueva para existir.
 */
import { join } from "node:path";
import { ToolRegistry } from "./_shared/agentRuntime/toolRegistry.js";
import { WorkflowEngine } from "./_shared/agentRuntime/workflowEngine.js";
import type { AuditEvent, Planner, RiskLevel, WorkflowPlan, WorkflowStep } from "./_shared/agentRuntime/types.js";
import { KNOWLEDGE_BLOCKS, retrieveKnowledge } from "./_shared/knowledge.js";
import { sendError, sendJson } from "./_shared/http.js";
import { UnknownSkillToolError, loadSkills, validateSkills, type SkillDefinition } from "./_shared/skills.js";
import type { ApiRequest, ApiResponse } from "./_shared/types.js";

export const KNOWLEDGE_TOOL = "knowledge.lookup";

const RISK_LEVELS: readonly RiskLevel[] = ["low", "medium", "high", "critical"];
const GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
const GEMINI_MODEL = "gemini-2.5-flash";
const MAX_MODEL_STEPS = 5;
const MAX_TASK_CHARS = 2_000;

export class MissingModelKeyError extends Error {
  constructor() {
    super(
      "Falta GEMINI_API_KEY (o GOOGLE_API_KEY): sin modelo no hay plan. Define la variable en Vercel y vuelve a desplegar.",
    );
    this.name = "MissingModelKeyError";
  }
}

/** El cliente mandó algo que no se puede usar: 400, no 502. */
export class RequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RequestError";
  }
}

export class PlanFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanFormatError";
  }
}

/** La herramienta que existe hoy: conocimiento curado, sin red ni claves. */
export function createToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register({
    name: KNOWLEDGE_TOOL,
    description: "Recupera el bloque de conocimiento curado que mejor responde a la pregunta (BM25 local, sin red).",
    risk: "low",
    requiresApproval: false,
    timeoutMs: 2_000,
    validate: (input: unknown): input is { query: string } => {
      if (typeof input !== "object" || input === null) return false;
      const query = (input as { query?: unknown }).query;
      return typeof query === "string" && query.trim().length > 0;
    },
    execute: async (input: { query: string }) => {
      const knowledge = retrieveKnowledge(input.query);
      return { query: input.query, found: knowledge !== null, knowledge, blocks: KNOWLEDGE_BLOCKS.length };
    },
  });
  return registry;
}

export function modelApiKey(env: Record<string, string | undefined>): string {
  return (env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY ?? "").trim();
}

interface ModelTool {
  name?: unknown;
  input?: unknown;
  reason?: unknown;
  risk?: unknown;
}

interface ModelStep {
  id?: unknown;
  description?: unknown;
  tool?: ModelTool | null;
}

function modelStep(raw: unknown, index: number, toolNames: readonly string[]): WorkflowStep {
  const step = (raw ?? {}) as ModelStep;
  const id = typeof step.id === "string" && step.id.trim() ? step.id.trim() : `paso-${index + 1}`;
  const description =
    typeof step.description === "string" && step.description.trim() ? step.description.trim() : `paso ${index + 1}`;
  const tool = step.tool && typeof step.tool === "object" ? step.tool : null;
  if (!tool) return { id, description };
  const name = typeof tool.name === "string" ? tool.name.trim() : "";
  if (!toolNames.includes(name)) {
    throw new PlanFormatError(`el plan pide una herramienta no registrada: ${name || "(sin nombre)"}`);
  }
  const risk: RiskLevel =
    typeof tool.risk === "string" && (RISK_LEVELS as readonly string[]).includes(tool.risk)
      ? (tool.risk as RiskLevel)
      : "low";
  return {
    id,
    description,
    tool: {
      name,
      input: tool.input ?? {},
      reason:
        typeof tool.reason === "string" && tool.reason.trim() ? tool.reason.trim() : `paso ${id} del plan`,
      risk,
    },
  };
}

/** Convierte el texto del modelo en un plan, o rompe si no es un plan usable. */
export function planFromModelText(text: string, toolNames: readonly string[]): WorkflowPlan {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new PlanFormatError("el modelo no devolvió un objeto JSON");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new PlanFormatError("el plan del modelo no es JSON válido");
  }
  const plan = (parsed ?? {}) as { goal?: unknown; steps?: unknown; risks?: unknown; requiresApproval?: unknown };
  const steps = Array.isArray(plan.steps) ? plan.steps.slice(0, MAX_MODEL_STEPS) : [];
  if (steps.length === 0) throw new PlanFormatError("el plan del modelo no tiene pasos");
  return {
    goal: typeof plan.goal === "string" && plan.goal.trim() ? plan.goal.trim() : "objetivo no declarado",
    steps: steps.map((raw, index) => modelStep(raw, index, toolNames)),
    risks: Array.isArray(plan.risks)
      ? plan.risks.filter((risk): risk is string => typeof risk === "string").slice(0, 10)
      : [],
    requiresApproval: plan.requiresApproval === true,
  };
}

const PLANNER_INSTRUCTIONS = [
  "Eres el planificador de Ai Tor. Descompón la tarea en pasos ejecutables.",
  'Responde SOLO con JSON: {"goal": string, "steps": [{"id": string, "description": string, "tool": {"name": string, "input": object, "reason": string, "risk": "low"|"medium"|"high"|"critical"}}], "risks": string[], "requiresApproval": boolean}',
  `Herramientas disponibles: ${KNOWLEDGE_TOOL} (input {query: string}). Usa solo esa.`,
  "Si un paso no necesita herramienta, omite tool. Máximo 5 pasos.",
].join("\n");

/** Planner por defecto: pide el plan a Gemini por REST (sin SDK nuevo). */
export function createModelPlanner(key: string, toolNames: readonly string[]): Planner {
  return {
    async plan(task: string): Promise<WorkflowPlan> {
      const response = await fetch(
        `${GEMINI_ENDPOINT}/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(key)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: `${PLANNER_INSTRUCTIONS}\n\nTAREA: ${task}` }] }],
            generationConfig: { temperature: 0.2, responseMimeType: "application/json" },
          }),
        },
      );
      if (!response.ok) throw new PlanFormatError(`el modelo respondió ${response.status}`);
      const payload = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = (payload.candidates?.[0]?.content?.parts ?? []).map((part) => part.text ?? "").join("");
      return planFromModelText(text, toolNames);
    },
  };
}

export interface AgentHandlerOptions {
  readonly planner?: Planner;
  readonly registry?: ToolRegistry;
  readonly skillsDirectory?: string;
  readonly env?: Record<string, string | undefined>;
}

interface StepAudit {
  stepId: string;
  tool: string;
  ok: boolean;
  durationMs: number | null;
}

function loadSkillsOrEmpty(directory: string): { skills: SkillDefinition[]; warning: string | null } {
  try {
    return { skills: loadSkills(directory), warning: null };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { skills: [], warning: `no hay skills en ${directory}` };
    }
    throw error;
  }
}

function readBody(req: ApiRequest): Record<string, unknown> {
  let body: unknown = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      throw new RequestError("el cuerpo no es JSON válido");
    }
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};
  return body as Record<string, unknown>;
}

/** El handler; `options` permite doblar planner y registro en las pruebas. */
export function createAgentHandler(options: AgentHandlerOptions = {}) {
  return async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    if (method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    if (method !== "POST") {
      sendError(res, 405, { error: "method not allowed", code: "method_not_allowed" }, { Allow: "POST, OPTIONS" });
      return;
    }

    try {
      const body = readBody(req);
      const task = typeof body.task === "string" ? body.task.trim() : "";
      if (!task) throw new RequestError("falta `task`");
      if (task.length > MAX_TASK_CHARS) throw new RequestError(`\`task\` supera ${MAX_TASK_CHARS} caracteres`);
      const actorId = typeof body.actorId === "string" && body.actorId.trim() ? body.actorId.trim() : "anonymous";

      const env = options.env ?? process.env;
      const registry = options.registry ?? createToolRegistry();
      const toolNames = registry.describe().map((tool) => tool.name);
      const { skills, warning } = loadSkillsOrEmpty(
        options.skillsDirectory ?? join(process.cwd(), ".agents", "skills"),
      );
      validateSkills(skills, toolNames);

      let planner = options.planner;
      if (!planner) {
        const key = modelApiKey(env);
        if (!key) throw new MissingModelKeyError();
        planner = createModelPlanner(key, toolNames);
      }

      const events: AuditEvent[] = [];
      const steps: StepAudit[] = [];
      const pending = new Map<string, { tool: string; at: number }>();
      const audit = async (event: AuditEvent): Promise<void> => {
        events.push(event);
        const stepId = String(event.data.stepId ?? "");
        if (event.type === "tool_requested") {
          pending.set(stepId, { tool: String(event.data.tool ?? ""), at: event.timestamp.getTime() });
        } else if (event.type === "tool_completed") {
          const started = pending.get(stepId);
          pending.delete(stepId);
          steps.push({
            stepId,
            tool: started?.tool ?? "",
            ok: event.data.ok === true,
            durationMs: started ? event.timestamp.getTime() - started.at : null,
          });
        }
      };

      const engine = new WorkflowEngine(planner, registry);
      const result = await engine.run(task, { actorId, audit });
      const status = result.status === "completed" ? 200 : result.status === "waiting_approval" ? 202 : 502;

      sendJson(
        req,
        res,
        status,
        {
          ok: result.status === "completed" || result.status === "waiting_approval",
          runId: result.runId,
          task,
          actorId,
          status: result.status,
          completedSteps: result.completedSteps,
          error: result.error ?? null,
          result: result.outputs,
          steps,
          audit: events.map((event) => ({ type: event.type, at: event.timestamp.toISOString(), data: event.data })),
          tools: registry.describe(),
          skills: skills.map((skill) => ({
            id: skill.id,
            name: skill.name,
            tools: [...skill.tools],
            pendingTools: [...skill.pendingTools],
          })),
          skillsWarning: warning,
        },
        { cache: "no-store" },
      );
    } catch (error) {
      if (error instanceof RequestError) {
        sendError(res, 400, { error: error.message, code: "invalid_request" });
        return;
      }
      if (error instanceof MissingModelKeyError) {
        sendError(res, 503, { error: error.message, code: "model_key_missing", retryAfterSeconds: 60 });
        return;
      }
      if (error instanceof UnknownSkillToolError) {
        sendError(res, 500, {
          error: error.message,
          code: "skill_tool_unknown",
          skill: error.skillId,
          missing: [...error.missing],
        });
        return;
      }
      if (error instanceof PlanFormatError) {
        sendError(res, 502, { error: error.message, code: "model_plan_invalid" });
        return;
      }
      console.error("[agent] fallo inesperado", error);
      sendError(res, 500, { error: "internal error", code: "internal_error" });
    }
  };
}

export default createAgentHandler();
