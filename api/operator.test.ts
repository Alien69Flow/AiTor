/**
 * `/api/operator` sin red: store fake en memoria y limiter inyectado.
 *
 * Lo que se fija: la puerta (sin clave, mala clave y placeholder dan el mismo
 * 401), la idempotencia (reintentar no duplica), las transiciones cerradas
 * (409) y que ningún secreto sale en una respuesta.
 */
import { describe, expect, it } from "vitest";
import { createOperatorHandler, proposalContentHash } from "./operator";
import type {
  AuditEntry,
  LeadRow,
  OperatorStore,
  ProposalRow,
} from "./_shared/operator/store";

const KEY = "clave-operador-de-prueba-suficientemente-larga-0123456789";
const ENV = { MUSE_OPERATOR_KEY: KEY };

function fakeStore(): OperatorStore & {
  leads: LeadRow[];
  proposals: ProposalRow[];
  events: { id: string }[];
  audits: AuditEntry[];
} {
  const leads: LeadRow[] = [];
  const proposals: ProposalRow[] = [];
  const events: { id: string }[] = [];
  const audits: AuditEntry[] = [];
  let seq = 0;
  const now = () => new Date().toISOString();
  return {
    leads,
    proposals,
    events,
    audits,
    async upsertLead(lead) {
      const existing = leads.find((row) => row.idempotency_key === lead.idempotency_key);
      if (existing) return { row: existing, created: false };
      const row: LeadRow = {
        ...lead,
        id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
        created_at: now(),
        updated_at: now(),
      };
      leads.push(row);
      return { row, created: true };
    },
    async listLeads(filter) {
      return leads
        .filter((row) => !filter.kind || row.kind === filter.kind)
        .filter((row) => !filter.status || row.status === filter.status)
        .slice(0, filter.limit);
    },
    async createProposal(proposal) {
      const existing = proposals.find(
        (row) => row.idempotency_key === proposal.idempotency_key,
      );
      if (existing) return { row: existing, created: false };
      const row: ProposalRow = {
        ...proposal,
        id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
        status: "pending",
        approved_at: null,
        created_at: now(),
        updated_at: now(),
      };
      proposals.push(row);
      return { row, created: true };
    },
    async listProposals(filter) {
      return proposals
        .filter((row) => !filter.platform || row.platform === filter.platform)
        .filter((row) => !filter.status || row.status === filter.status)
        .slice(0, filter.limit);
    },
    async getProposal(id) {
      return proposals.find((row) => row.id === id) ?? null;
    },
    async transitionProposal(id, from, patch) {
      const row = proposals.find((item) => item.id === id);
      if (!row || row.status !== from) return null;
      Object.assign(row, patch, { updated_at: now() });
      return row;
    },
    async ingestEvent(event) {
      const existing = event.idempotency_key
        ? events.find((row) => row.id === event.idempotency_key)
        : undefined;
      if (existing) return { row: existing, created: false };
      const row = { id: event.idempotency_key ?? `event-${++seq}` };
      events.push(row);
      return { row, created: true };
    },
    async audit(entry) {
      audits.push(entry);
    },
  };
}

function mockRes() {
  const headers: Record<string, string> = {};
  let status = 0;
  let body: unknown = null;
  const res = {
    statusCode: 200,
    status(code: number) {
      status = code;
      res.statusCode = code;
      return res;
    },
    setHeader(name: string, value: unknown) {
      headers[name.toLowerCase()] = String(value);
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
    end() {
      return res;
    },
  };
  return { res, snap: () => ({ status, body: body as Record<string, unknown>, headers }) };
}

async function call(
  handler: ReturnType<typeof createOperatorHandler>,
  body: unknown,
  headers: Record<string, string> = { "x-api-key": KEY },
  method = "POST",
) {
  const { res, snap } = mockRes();
  await handler(
    { method, headers, url: "/api/operator", body } as never,
    res as never,
  );
  return snap();
}

const makeHandler = (
  store: OperatorStore | null = fakeStore(),
  env: Record<string, string | undefined> = ENV,
) =>
  createOperatorHandler({
    store,
    env,
    rateLimit: async () => true,
  });

const leadData = {
  kind: "investor",
  source: "instagram",
  utm_campaign: "lanzamiento_dic2026",
  contact_channel: "telegram",
  contact_value: "@ejemplo",
  consent: true,
  idempotency_key: "lead-1",
};

const proposalData = {
  platform: "threads",
  body: "Estoy construyendo AiTor en público. Pruébalo en Telegram.",
  cta: "https://t.me/Alien69Bot",
  idempotency_key: "proposal-1",
};

describe("auth de la capa operador", () => {
  it("sin clave, con mala clave y con placeholder responde el mismo 401", async () => {
    const handler = makeHandler();
    for (const headers of [{}, { "x-api-key": "otra-clave-distinta-y-larga-0123456789" }]) {
      const result = await call(handler, { action: "health" }, headers);
      expect(result.status).toBe(401);
      expect(result.body.code).toBe("unauthorized");
      expect(JSON.stringify(result.body)).not.toContain(KEY);
    }
    const placeholder = makeHandler(fakeStore(), {
      MUSE_OPERATOR_KEY: "tu_clave_aqui_pon_una_de_verdad_0123456789",
    });
    const result = await call(
      placeholder,
      { action: "health" },
      { "x-api-key": "tu_clave_aqui_pon_una_de_verdad_0123456789" },
    );
    expect(result.status).toBe(401);
  });

  it("sin MUSE_OPERATOR_KEY configurada todo queda cerrado (fail-closed)", async () => {
    const handler = makeHandler(fakeStore(), {});
    const result = await call(handler, { action: "health" });
    expect(result.status).toBe(401);
  });

  it("health con clave responde sin secretos y con no-store", async () => {
    const handler = makeHandler();
    const result = await call(handler, { action: "health" });
    expect(result.status).toBe(200);
    expect(result.body.ok).toBe(true);
    expect(result.body.storeConfigured).toBe(true);
    expect(result.headers["cache-control"]).toBe("no-store");
    expect(JSON.stringify(result.body)).not.toContain(KEY);
  });

  it("método no permitido -> 405", async () => {
    const handler = makeHandler();
    const result = await call(handler, { action: "health" }, { "x-api-key": KEY }, "GET");
    expect(result.status).toBe(405);
  });

  it("rate limit denegado corta antes de auth", async () => {
    const handler = createOperatorHandler({
      store: fakeStore(),
      env: ENV,
      rateLimit: async (_req, res) => {
        res.status(429).json({ error: "too many requests" });
        return false;
      },
    });
    const result = await call(handler, { action: "health" }, {});
    expect(result.status).toBe(429);
  });
});

describe("leads", () => {
  it("crea y el reintento idempotente no duplica ni modifica", async () => {
    const store = fakeStore();
    const handler = makeHandler(store);
    const first = await call(handler, { action: "leads.upsert", data: leadData });
    expect(first.status).toBe(201);
    expect(first.body.created).toBe(true);

    const retry = await call(handler, {
      action: "leads.upsert",
      data: { ...leadData, notes: "nota distinta en el reintento" },
    });
    expect(retry.status).toBe(200);
    expect(retry.body.created).toBe(false);
    expect(store.leads).toHaveLength(1);
    expect(store.leads[0].notes).toBeNull();
    expect(store.audits.map((entry) => entry.action)).toEqual([
      "leads.upsert",
      "leads.upsert",
    ]);
    // La auditoría no guarda contacto ni notas.
    expect(JSON.stringify(store.audits)).not.toContain("@ejemplo");
  });

  it("contacto sin consentimiento -> 400 y campos extra -> 400", async () => {
    const handler = makeHandler();
    const noConsent = await call(handler, {
      action: "leads.upsert",
      data: { ...leadData, consent: false },
    });
    expect(noConsent.status).toBe(400);
    const extra = await call(handler, {
      action: "leads.upsert",
      data: { ...leadData, service_role: "no" },
    });
    expect(extra.status).toBe(400);
  });

  it("lista con filtro y límite acotado", async () => {
    const store = fakeStore();
    const handler = makeHandler(store);
    await call(handler, { action: "leads.upsert", data: leadData });
    const listed = await call(handler, {
      action: "leads.list",
      data: { kind: "investor", limit: 10 },
    });
    expect(listed.status).toBe(200);
    expect(listed.body.leads).toHaveLength(1);
    const badLimit = await call(handler, {
      action: "leads.list",
      data: { limit: 500 },
    });
    expect(badLimit.status).toBe(400);
  });
});

describe("propuestas", () => {
  it("crea pending con hash de servidor y aprueba sellando el mismo hash", async () => {
    const store = fakeStore();
    const handler = makeHandler(store);
    const created = await call(handler, {
      action: "proposals.create",
      data: proposalData,
    });
    expect(created.status).toBe(201);
    const proposal = created.body.proposal as ProposalRow;
    expect(proposal.status).toBe("pending");
    expect(proposal.content_hash).toBe(
      proposalContentHash({
        platform: "threads",
        body: proposalData.body,
        cta: proposalData.cta,
        media_refs: [],
      }),
    );

    const retry = await call(handler, {
      action: "proposals.create",
      data: proposalData,
    });
    expect(retry.body.created).toBe(false);
    expect(store.proposals).toHaveLength(1);

    const approved = await call(handler, {
      action: "proposals.transition",
      data: { id: proposal.id, to: "approved" },
    });
    expect(approved.status).toBe(200);
    const approvedRow = approved.body.proposal as ProposalRow;
    expect(approvedRow.status).toBe("approved");
    expect(approvedRow.content_hash).toBe(proposal.content_hash);
    expect(approvedRow.approved_at).not.toBeNull();
  });

  it("transición inválida -> 409 y terminal no se mueve", async () => {
    const store = fakeStore();
    const handler = makeHandler(store);
    const created = await call(handler, {
      action: "proposals.create",
      data: proposalData,
    });
    const id = (created.body.proposal as ProposalRow).id;

    const skip = await call(handler, {
      action: "proposals.transition",
      data: { id, to: "published" },
    });
    expect(skip.status).toBe(409);

    await call(handler, {
      action: "proposals.transition",
      data: { id, to: "rejected" },
    });
    const afterTerminal = await call(handler, {
      action: "proposals.transition",
      data: { id, to: "approved" },
    });
    expect(afterTerminal.status).toBe(409);
  });

  it("media_refs no https -> 400", async () => {
    const handler = makeHandler();
    const result = await call(handler, {
      action: "proposals.create",
      data: { ...proposalData, media_refs: ["javascript:alert(1)"] },
    });
    expect(result.status).toBe(400);
  });
});

describe("métricas y errores", () => {
  it("ingiere evento idempotente y rechaza metadata anidada", async () => {
    const store = fakeStore();
    const handler = makeHandler(store);
    const data = {
      event: "bot.start",
      source: "instagram",
      campaign: "lanzamiento_dic2026",
      metadata: { qualified: true, count: 1 },
      idempotency_key: "event-1",
    };
    const first = await call(handler, { action: "metrics.ingest", data });
    expect(first.status).toBe(201);
    const retry = await call(handler, { action: "metrics.ingest", data });
    expect(retry.body.created).toBe(false);
    expect(store.events).toHaveLength(1);

    const nested = await call(handler, {
      action: "metrics.ingest",
      data: { ...data, idempotency_key: "event-2", metadata: { nota: { x: 1 } } },
    });
    expect(nested.status).toBe(400);
  });

  it("acción desconocida y cuerpo enorme se rechazan", async () => {
    const handler = makeHandler();
    const unknown = await call(handler, { action: "social.publish", data: {} });
    expect(unknown.status).toBe(400);
    const huge = await call(handler, {
      action: "leads.upsert",
      data: { ...leadData, notes: "x".repeat(40_000) },
    });
    expect(huge.status).toBe(413);
  });

  it("sin store configurado las escrituras dan 503 saneado", async () => {
    const handler = makeHandler(null);
    const result = await call(handler, { action: "leads.upsert", data: leadData });
    expect(result.status).toBe(503);
    expect(result.body.code).toBe("store_not_configured");
  });
});
