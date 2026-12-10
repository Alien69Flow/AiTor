import { describe, expect, it } from "vitest";
import {
  answerFrom,
  createRegistry,
  KNOWLEDGE_TOOL,
  knowledgePlanner,
  readQuestion,
  runAgent,
} from "../../api/agent";

describe("registro de herramientas", () => {
  it("tiene una sola herramienta, de riesgo bajo y sin aprobación", () => {
    const tools = createRegistry().describe();
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({
      name: KNOWLEDGE_TOOL,
      risk: "low",
      requiresApproval: false,
    });
  });
});

describe("plan", () => {
  it("toma nombre y riesgo del registro, sin copiarlos", async () => {
    const plan = await knowledgePlanner.plan("¿cómo funciona la DAO?", {});
    const [tool] = createRegistry().describe();
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0].tool?.name).toBe(tool.name);
    expect(plan.steps[0].tool?.risk).toBe(tool.risk);
  });
});

describe("runAgent", () => {
  it("una pregunta de la DAO devuelve el bloque de la DAO", async () => {
    const run = await runAgent("¿cómo funciona la gobernanza de la DAO?");
    expect(run.status).toBe("completed");
    expect(run.completedSteps).toBe(1);
    expect(answerFrom(run)).toContain("AlienFlowSpace DAO");
  });

  it("una pregunta del núcleo teórico no trae el bloque de la DAO", async () => {
    const answer = answerFrom(await runAgent("¿qué significa la constante 16.18?"));
    expect(answer).toContain("física unificada");
    expect(answer).not.toContain("Web3/Web4/Web5");
  });

  it("fuera de dominio no inventa contexto: answer sale null", async () => {
    const run = await runAgent("dame un resumen del clima en Madrid");
    expect(run.status).toBe("completed");
    expect(answerFrom(run)).toBeNull();
  });

  it("la misma pregunta dos veces da el mismo bloque y distinto runId", async () => {
    const first = await runAgent("tesorería de la DAO");
    const second = await runAgent("tesorería de la DAO");
    expect(answerFrom(second)).toBe(answerFrom(first));
    expect(second.runId).not.toBe(first.runId);
  });

  it("el recorte de la pregunta no cambia el bloque", async () => {
    const padded = await runAgent("   tesorería de la DAO   ");
    expect(answerFrom(padded)).toContain("AlienFlowSpace DAO");
  });
});

describe("readQuestion", () => {
  it("acepta question y task, y recorta los espacios", () => {
    expect(readQuestion({ question: "  hola  " })).toEqual({ question: "hola" });
    expect(readQuestion({ task: "dao" })).toEqual({ question: "dao" });
  });

  it("rechaza vacío, tipo erróneo y texto largo", () => {
    expect(readQuestion({})).toHaveProperty("error");
    expect(readQuestion({ question: "   " })).toHaveProperty("error");
    expect(readQuestion({ question: 12 })).toHaveProperty("error");
    expect(readQuestion({ question: "x".repeat(501) })).toHaveProperty("error");
  });
});
