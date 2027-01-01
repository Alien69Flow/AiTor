/**
 * Almacén de la capa operador: Supabase REST con service role, solo servidor.
 *
 * La service role vive en el entorno de Vercel y nunca sale de aquí: ni en
 * respuestas, ni en logs, ni hacia Muse. Las tablas tienen RLS sin políticas
 * para `anon`/`authenticated`, así que esta es la única puerta.
 *
 * El handler depende de la interfaz `OperatorStore`, no de Supabase: los
 * tests inyectan un fake en memoria y no tocan red.
 *
 * Idempotencia: las escrituras con `idempotency_key` usan
 * `resolution=ignore-duplicates`. Un reintento devuelve la fila existente con
 * `created:false` y no la modifica; cambiar un lead es otra operación, no un
 * efecto colateral de reintentar.
 */
import type {
  FunnelEventInput,
  LeadInput,
  ListFilter,
  ProposalInput,
  ProposalStatus,
} from "./validation.js";

export interface LeadRow extends LeadInput {
  id: string;
  created_at: string;
  updated_at: string;
}

export interface ProposalRow extends ProposalInput {
  id: string;
  status: ProposalStatus;
  content_hash: string;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuditEntry {
  actor: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  result: "ok" | "conflict" | "error";
  request_id: string;
}

export interface InsertResult<T> {
  row: T;
  created: boolean;
}

export interface OperatorStore {
  upsertLead(lead: LeadInput): Promise<InsertResult<LeadRow>>;
  listLeads(filter: ListFilter): Promise<LeadRow[]>;
  createProposal(
    proposal: ProposalInput & { content_hash: string },
  ): Promise<InsertResult<ProposalRow>>;
  listProposals(filter: ListFilter): Promise<ProposalRow[]>;
  getProposal(id: string): Promise<ProposalRow | null>;
  /**
   * Transición atómica: solo aplica si la fila sigue en `from`. Devuelve
   * `null` si otra petición ganó la carrera (el handler responde 409).
   */
  transitionProposal(
    id: string,
    from: ProposalStatus,
    patch: Partial<Pick<ProposalRow, "status" | "content_hash" | "approved_at">>,
  ): Promise<ProposalRow | null>;
  ingestEvent(event: FunnelEventInput): Promise<InsertResult<{ id: string }>>;
  audit(entry: AuditEntry): Promise<void>;
}

/** Error de almacén saneado: el handler lo traduce sin filtrar detalle. */
export class OperatorStoreError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = "OperatorStoreError";
    this.status = status;
  }
}

const TIMEOUT_MS = 5_000;

export interface SupabaseStoreConfig {
  url: string;
  serviceRoleKey: string;
  fetchFn?: typeof fetch;
}

/** Configuración desde el entorno, o `null` si falta alguna pieza. */
export function supabaseStoreConfig(
  env: Record<string, string | undefined> = process.env,
): SupabaseStoreConfig | null {
  const url = (env.AUTH_SUPABASE_URL || env.VITE_AUTH_SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !serviceRoleKey) return null;
  // La URL debe ser HTTPS: la service role viaja en cabecera en cada llamada.
  try {
    if (new URL(url).protocol !== "https:") return null;
  } catch {
    return null;
  }
  return { url, serviceRoleKey };
}

export function createSupabaseOperatorStore(
  config: SupabaseStoreConfig,
): OperatorStore {
  const fetchFn = config.fetchFn ?? fetch;

  async function request<T>(
    path: string,
    init: { method: string; body?: unknown; prefer?: string },
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetchFn(`${config.url}/rest/v1/${path}`, {
        method: init.method,
        headers: {
          apikey: config.serviceRoleKey,
          Authorization: `Bearer ${config.serviceRoleKey}`,
          "Content-Type": "application/json",
          ...(init.prefer ? { Prefer: init.prefer } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      // Sin detalle: la URL y la causa pueden llevar información interna.
      throw new OperatorStoreError("operator store unreachable");
    }
    if (!response.ok) {
      throw new OperatorStoreError(
        "operator store rejected the request",
        response.status === 409 ? 409 : 502,
      );
    }
    const text = await response.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  async function insertIdempotent<T extends { id: string }>(
    table: string,
    record: Record<string, unknown>,
    idempotencyKey: string | null,
  ): Promise<InsertResult<T>> {
    const rows = await request<T[]>(`${table}?on_conflict=idempotency_key`, {
      method: "POST",
      body: record,
      prefer: "resolution=ignore-duplicates,return=representation",
    });
    if (rows.length > 0) return { row: rows[0], created: true };
    if (!idempotencyKey) throw new OperatorStoreError("operator store returned no row");
    const existing = await request<T[]>(
      `${table}?idempotency_key=eq.${encodeURIComponent(idempotencyKey)}&select=*&limit=1`,
      { method: "GET" },
    );
    if (existing.length === 0) {
      throw new OperatorStoreError("operator store conflict without existing row", 409);
    }
    return { row: existing[0], created: false };
  }

  function listQuery(table: string, filter: ListFilter, columns: string[]): string {
    const params = new URLSearchParams({
      select: "*",
      order: "created_at.desc",
      limit: String(filter.limit),
    });
    for (const column of columns) {
      const value = (filter as unknown as Record<string, unknown>)[column];
      if (typeof value === "string" && value) params.set(column, `eq.${value}`);
    }
    return `${table}?${params.toString()}`;
  }

  return {
    upsertLead: (lead) =>
      insertIdempotent<LeadRow>("operator_leads", { ...lead }, lead.idempotency_key),

    listLeads: (filter) =>
      request<LeadRow[]>(listQuery("operator_leads", filter, ["kind", "status"]), {
        method: "GET",
      }),

    createProposal: (proposal) =>
      insertIdempotent<ProposalRow>(
        "content_proposals",
        { ...proposal, status: "pending" },
        proposal.idempotency_key,
      ),

    listProposals: (filter) =>
      request<ProposalRow[]>(
        listQuery("content_proposals", filter, ["platform", "status"]),
        { method: "GET" },
      ),

    async getProposal(id) {
      const rows = await request<ProposalRow[]>(
        `content_proposals?id=eq.${encodeURIComponent(id)}&select=*&limit=1`,
        { method: "GET" },
      );
      return rows[0] ?? null;
    },

    async transitionProposal(id, from, patch) {
      const rows = await request<ProposalRow[]>(
        `content_proposals?id=eq.${encodeURIComponent(id)}&status=eq.${from}`,
        {
          method: "PATCH",
          body: patch,
          prefer: "return=representation",
        },
      );
      return rows[0] ?? null;
    },

    ingestEvent: (event) =>
      insertIdempotent<{ id: string }>(
        "funnel_events",
        { ...event },
        event.idempotency_key,
      ),

    async audit(entry) {
      await request<unknown>("operator_audit_log", {
        method: "POST",
        body: entry,
        prefer: "return=minimal",
      });
    },
  };
}
