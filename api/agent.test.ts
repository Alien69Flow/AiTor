import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { Planner } from "../backend/agents/runtime/types.js";
import type { ApiRequest, ApiResponse } from "./_shared/types.js";
import { KNOWLEDGE_TOOL, PlanFormatError, createAgentHandler, planFromModelText } from "./agent.js";

/** Vitest arranca con la raíz del repo como directorio de trabajo. */
const SKILLS_DIR = resolve(process.cwd(), ".agents", "skills");

interface AgentBody {
  ok: boolean;
  status: string;
  completedSteps: number;
  result: Array<{ ok: boolean; output?: { query: string; found: boolean; knowledge: string | null; blocks: number } }>;
  steps: Array<{ stepId: string; tool: string; ok: boolean; durationMs: number | null }>;
  audit: Array<{ type: string; at: string; data: Record<string, unknown> }>;
  skills: Array<{ id: string; name: string; tools: string[] }>;
  tools: Array<{ name: string }>;
}

function makeRes(): { res: ApiResponse; state: { statusCode: number; body: unknown } } {
  const state: { statusCode: number; body: unknown } = { statusCode: 200, body: undefined };
  const res: ApiResponse = {
    get statusCode() {
      return state.statusCode;
    },
    set statusCode(code: number) {
      state.statusCode = code;
    },
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(body: unknown) {
      state.body = body;
      return res;
    },
    setHeader() {
      return res;
    },
    end() {
      return res;
    },
  };
  return { res, state };
}

function post(body: unknown, method = "POST"): ApiRequest {
  return { method, headers: {}, body };
}

const twoStepPlanner: Planner = {
  async plan(task: string) {
    return {
      goal: `responder: ${task}`,
      steps: [
        {
          id: "recuperar",
          description: "recuperar el bloque de conocimiento curado",
          tool: {
            name: KNOWLEDGE_TOOL,
            input: { query: task },
            reason: "la respuesta necesita el contexto curado",
            risk: "low",
          },
        },
        { id: "componer", description: "componer la respuesta con lo recuperado" },
      ],
      risks: [],
      requiresApproval: false,
    };
  },
};

describe("POST /api/agent", () => {
  it("ejecuta el plan completo con una herramienta real y devuelve auditoría", async () => {
    const handler = createAgentHandler({ planner: twoStepPlanner, skillsDirectory: SKILLS_DIR, env: {} });
    const { res, state } = makeRes();

    await handler(post({ task: "¿cómo funciona la tesoreria de la DAO?" }), res);

    expect(state.statusCode).toBe(200);
    const body = state.body as AgentBody;
    expect(body.status).toBe("completed");
    expect(body.completedSteps).toBe(1);
    expect(body.result).toHaveLength(1);
    expect(body.result[0].ok).toBe(true);
    expect(body.result[0].output?.found).toBe(true);
    expect(body.result[0].output?.knowledge).toContain("CONOCIMIENTO");

    expect(body.steps).toHaveLength(1);
    expect(body.steps[0].stepId).toBe("recuperar");
    expect(body.steps[0].tool).toBe(KNOWLEDGE_TOOL);
    expect(body.steps[0].ok).toBe(true);
    expect(typeof body.steps[0].durationMs).toBe("number");

    expect(body.audit.map((event) => event.type)).toEqual(
      expect.arrayContaining(["plan", "tool_requested", "tool_completed"]),
    );
    expect(body.tools.map((tool) => tool.name)).toContain(KNOWLEDGE_TOOL);
    expect(body.skills.map((skill) => skill.id)).toContain("knowledge-curator");
  });

  it("acepta el cuerpo como cadena JSON", async () => {
    const handler = createAgentHandler({ planner: twoStepPlanner, skillsDirectory: SKILLS_DIR, env: {} });
    const { res, state } = makeRes();

    await handler(post(JSON.stringify({ task: "tesoreria", actorId: "prueba" })), res);

    expect(state.statusCode).toBe(200);
    expect((state.body as AgentBody).status).toBe("completed");
  });

  it("responde 400 con un cuerpo que no es JSON", async () => {
    const handler = createAgentHandler({ planner: twoStepPlanner, skillsDirectory: SKILLS_DIR, env: {} });
    const { res, state } = makeRes();

    await handler(post("{ esto no es json"), res);

    expect(state.statusCode).toBe(400);
    expect((state.body as { code: string }).code).toBe("invalid_request");
  });

  it("responde 400 sin task", async () => {
    const handler = createAgentHandler({ planner: twoStepPlanner, skillsDirectory: SKILLS_DIR, env: {} });
    const { res, state } = makeRes();

    await handler(post({ actorId: "x" }), res);

    expect(state.statusCode).toBe(400);
    expect((state.body as { code: string }).code).toBe("invalid_request");
  });

  it("responde 405 fuera de POST", async () => {
    const handler = createAgentHandler({ planner: twoStepPlanner, skillsDirectory: SKILLS_DIR, env: {} });
    const { res, state } = makeRes();

    await handler(post(undefined, "GET"), res);

    expect(state.statusCode).toBe(405);
  });

  it("responde 503 y no inventa plan cuando falta la clave del modelo", async () => {
    const handler = createAgentHandler({ skillsDirectory: SKILLS_DIR, env: {} });
    const { res, state } = makeRes();

    await handler(post({ task: "hola" }), res);

    expect(state.statusCode).toBe(503);
    const body = state.body as { code: string; error: string };
    expect(body.code).toBe("model_key_missing");
    expect(body.error).toContain("GEMINI_API_KEY");
  });

  it("responde 500 si una skill declara una herramienta inexistente", async () => {
    const directory = mkdtempSync(join(tmpdir(), "aitor-agent-skills-"));
    try {
      writeFileSync(join(directory, "rota.md"), "---\nid: rota\ntools: [ghost.tool]\n---\n# Rota\n", "utf8");
      const handler = createAgentHandler({ skillsDirectory: directory, env: {} });
      const { res, state } = makeRes();

      await handler(post({ task: "hola" }), res);

      expect(state.statusCode).toBe(500);
      const body = state.body as { code: string; missing: string[] };
      expect(body.code).toBe("skill_tool_unknown");
      expect(body.missing).toEqual(["ghost.tool"]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe("planFromModelText", () => {
  it("normaliza un plan válido y rellena lo que falta", () => {
    const text = `Aquí tienes el plan:\n${JSON.stringify({
      goal: "objetivo",
      steps: [
        {
          description: "recuperar contexto",
          tool: { name: KNOWLEDGE_TOOL, input: { query: "dao" }, reason: "contexto", risk: "low" },
        },
      ],
      risks: ["alucinacion"],
    })}`;

    const plan = planFromModelText(text, [KNOWLEDGE_TOOL]);
    expect(plan.goal).toBe("objetivo");
    expect(plan.steps[0].id).toBe("paso-1");
    expect(plan.steps[0].tool?.name).toBe(KNOWLEDGE_TOOL);
    expect(plan.risks).toEqual(["alucinacion"]);
    expect(plan.requiresApproval).toBe(false);
  });

  it("rechaza un plan que pide una herramienta no registrada", () => {
    const text = JSON.stringify({ goal: "x", steps: [{ id: "a", tool: { name: "ghost.tool", input: {} } }] });
    let error: unknown = null;
    try {
      planFromModelText(text, [KNOWLEDGE_TOOL]);
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(PlanFormatError);
  });

  it("rechaza un texto sin JSON y un plan sin pasos", () => {
    expect(() => planFromModelText("sin json", [KNOWLEDGE_TOOL])).toThrow(PlanFormatError);
    expect(() => planFromModelText('{"steps":[]}', [KNOWLEDGE_TOOL])).toThrow(PlanFormatError);
  });
});
