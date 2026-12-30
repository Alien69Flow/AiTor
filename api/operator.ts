/**
 * `POST /api/operator` — capa operador Muse↔AiTor (crecimiento).
 *
 * Ruta separada a propósito: las herramientas de `api/mcp.ts` se ofrecen al
 * modelo Gemini para usuarios pro/dao, y estas acciones (leads, propuestas,
 * métricas) no deben poder invocarse desde un prompt de usuario. Aquí solo
 * entra quien tenga `MUSE_OPERATOR_KEY`, una clave revocable de alcance
 * mínimo, distinta de `OPERATOR_KEY`, de la service role y del token del bot.
 *
 * Qué hace: registrar y listar leads, crear/listar propuestas de contenido,
 * transicionar su estado con reglas cerradas e ingerir eventos de funnel.
 * Qué NO hace: publicar en redes, gastar en anuncios, enviar Telegram ni
 * cambiar tiers. Publicar sigue siendo decisión humana sobre el texto exacto,
 * y lo ejecuta Muse con sus conectores Meta tras aprobación.
 *
 * Forma de la petición: `{ "action": "leads.upsert", "data": { ... } }`.
 * Respuestas JSON con `Cache-Control: no-store`; errores con forma estable
 * `{ error, code, requestId }` y sin detalle interno.
 */
import { createHash, randomUUID } from "crypto";
import type { ApiRequest, ApiResponse } from "./_shared/types.js";
import { header } from "./_shared/types.js";
import { sendError, sendJson, withApi } from "./_shared/http.js";
import { checkRateLimit } from "./_shared/rate-limit.js";
import { isAuthorizedOperator, isOperatorConfigured } from "./_shared/operator/auth.js";
import {
  createSupabaseOperatorStore,
  supabaseStoreConfig,
  OperatorStoreError,
  type OperatorStore,
  type ProposalRow,
} from "./_shared/operator/store.js";
import {
  PROPOSAL_TRANSITIONS,
  validateFunnelEvent,
  validateLead,
  validateListFilter,
  validateProposal,
  validateTransition,
  type ProposalInput,
} from "./_shared/operator/validation.js";

export const maxDuration = 10;

/** Tope del cuerpo: leads y propuestas son texto corto, no documentos. */
export const MAX_BODY_BYTES = 32_768;

export const OPERATOR_ACTIONS = [
  "health",
  "leads.upsert",
  "leads.list",
  "proposals.create",
  "proposals.list",
  "proposals.transition",
  "metrics.ingest",
] as const;
export type OperatorAction = (typeof OPERATOR_ACTIONS)[number];

export interface OperatorHandlerDeps {
  /** Store inyectable para tests; por defecto, Supabase desde el entorno. */
  store?: OperatorStore | null;
  env?: Record<string, string | undefined>;
  /** Limiter inyectable; por defecto, fail-closed con Redis. */
  rateLimit?: (req: ApiRequest, res: ApiResponse) => Promise<boolean>;
}

/**
 * Hash canónico del contenido de una propuesta. Se calcula en servidor al
 * crear y se recalcula al aprobar: lo aprobado es exactamente este texto,
 * esta plataforma, este CTA y estos medios. Si algo cambia, el hash cambia.
 */
export function proposalContentHash(
  proposal: Pick<ProposalInput, "platform" | "body" | "cta" | "media_refs">,
): string {
  const canonical = JSON.stringify({
    platform: proposal.platform,
    body: proposal.body,
    cta: proposal.cta ?? null,
    media_refs: proposal.media_refs,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

function parseBody(req: ApiRequest): { value: unknown } | { error: string; status: number } {
  const declared = Number(header(req, "content-length") || "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return { error: "body too large", status: 413 };
  }
  let value: unknown = req.body;
  if (typeof value === "string") {
    if (value.length > MAX_BODY_BYTES) return { error: "body too large", status: 413 };
    try {
      value = JSON.parse(value);
    } catch {
      return { error: "body must be valid JSON", status: 400 };
    }
  } else if (value !== undefined && value !== null) {
    if (JSON.stringify(value).length > MAX_BODY_BYTES) {
      return { error: "body too large", status: 413 };
    }
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { error: "body must be a JSON object", status: 400 };
  }
  return { value };
}

export function createOperatorHandler(
  deps: OperatorHandlerDeps = {},
): (req: ApiRequest, res: ApiResponse) => Promise<void> {
  const env = deps.env ?? process.env;

  const resolveStore = (): OperatorStore | null => {
    if (deps.store !== undefined) return deps.store;
    const config = supabaseStoreConfig(env);
    return config ? createSupabaseOperatorStore(config) : null;
  };

  const handle = async (req: ApiRequest, res: ApiResponse): Promise<void> => {
    const requestId = randomUUID();

    // Rate limit antes de auth: adivinar la clave también cuesta cuota.
    const limiter =
      deps.rateLimit ??
      ((r: ApiRequest, s: ApiResponse) =>
        checkRateLimit(r, s, {
          name: "operator",
          limit: 60,
          windowSec: 60,
          failClosed: true,
        }));
    if (!(await limiter(req, res))) return;

    if (!isAuthorizedOperator(header(req, "x-api-key"), env)) {
      sendError(res, 401, {
        error: "unauthorized",
        code: "unauthorized",
        requestId,
      });
      return;
    }

    const parsed = parseBody(req);
    if ("error" in parsed) {
      sendError(res, parsed.status, {
        error: parsed.error,
        code: parsed.status === 413 ? "body_too_large" : "invalid_body",
        requestId,
      });
      return;
    }

    const body = parsed.value as Record<string, unknown>;
    const extra = Object.keys(body).filter((key) => key !== "action" && key !== "data");
    if (extra.length > 0) {
      sendError(res, 400, {
        error: `campo no permitido: ${extra[0]}`,
        code: "invalid_body",
        requestId,
      });
      return;
    }
    const action = body.action;
    if (
      typeof action !== "string" ||
      !OPERATOR_ACTIONS.includes(action as OperatorAction)
    ) {
      sendError(res, 400, {
        error: `action debe ser una de: ${OPERATOR_ACTIONS.join(", ")}`,
        code: "invalid_action",
        requestId,
      });
      return;
    }
    const data = body.data;

    if (action === "health") {
      if (data !== undefined) {
        sendError(res, 400, {
          error: "health no acepta data",
          code: "invalid_body",
          requestId,
        });
        return;
      }
      sendJson(req, res, 200, {
        ok: true,
        service: "operator",
        operatorConfigured: isOperatorConfigured(env),
        storeConfigured: resolveStore() !== null,
        actions: OPERATOR_ACTIONS,
        requestId,
      });
      return;
    }

    const store = resolveStore();
    if (!store) {
      sendError(res, 503, {
        error: "operator store is not configured",
        code: "store_not_configured",
        requestId,
      });
      return;
    }

    const audit = async (
      entityType: string,
      entityId: string | null,
      result: "ok" | "conflict" | "error",
    ): Promise<void> => {
      try {
        // Auditoría sin notas ni contactos: quién, qué, sobre qué y resultado.
        await store.audit({
          actor: "muse-operator",
          action,
          entity_type: entityType,
          entity_id: entityId,
          result,
          request_id: requestId,
        });
      } catch {
        console.error(`[operator] audit failed action=${action} requestId=${requestId}`);
      }
    };

    try {
      switch (action as OperatorAction) {
        case "leads.upsert": {
          const lead = validateLead(data);
          if (!lead.ok) {
            sendError(res, 400, { error: lead.error, code: "invalid_lead", requestId });
            return;
          }
          const result = await store.upsertLead(lead.value);
          await audit("operator_lead", result.row.id, "ok");
          sendJson(req, res, result.created ? 201 : 200, {
            ok: true,
            created: result.created,
            lead: result.row,
            requestId,
          });
          return;
        }
        case "leads.list": {
          const filter = validateListFilter(data, "leads");
          if (!filter.ok) {
            sendError(res, 400, { error: filter.error, code: "invalid_filter", requestId });
            return;
          }
          const leads = await store.listLeads(filter.value);
          sendJson(req, res, 200, { ok: true, leads, requestId });
          return;
        }
        case "proposals.create": {
          const proposal = validateProposal(data);
          if (!proposal.ok) {
            sendError(res, 400, {
              error: proposal.error,
              code: "invalid_proposal",
              requestId,
            });
            return;
          }
          const result = await store.createProposal({
            ...proposal.value,
            content_hash: proposalContentHash(proposal.value),
          });
          await audit("content_proposal", result.row.id, "ok");
          sendJson(req, res, result.created ? 201 : 200, {
            ok: true,
            created: result.created,
            proposal: result.row,
            requestId,
          });
          return;
        }
        case "proposals.list": {
          const filter = validateListFilter(data, "proposals");
          if (!filter.ok) {
            sendError(res, 400, { error: filter.error, code: "invalid_filter", requestId });
            return;
          }
          const proposals = await store.listProposals(filter.value);
          sendJson(req, res, 200, { ok: true, proposals, requestId });
          return;
        }
        case "proposals.transition": {
          const transition = validateTransition(data);
          if (!transition.ok) {
            sendError(res, 400, {
              error: transition.error,
              code: "invalid_transition",
              requestId,
            });
            return;
          }
          const current: ProposalRow | null = await store.getProposal(transition.value.id);
          if (!current) {
            sendError(res, 404, {
              error: "proposal not found",
              code: "not_found",
              requestId,
            });
            return;
          }
          const allowed = PROPOSAL_TRANSITIONS[current.status];
          if (!allowed.includes(transition.value.to)) {
            await audit("content_proposal", current.id, "conflict");
            sendError(res, 409, {
              error: `transición no permitida: ${current.status} -> ${transition.value.to}`,
              code: "invalid_transition",
              requestId,
            });
            return;
          }
          const patch: Partial<
            Pick<ProposalRow, "status" | "content_hash" | "approved_at">
          > = { status: transition.value.to };
          if (transition.value.to === "approved") {
            // El hash aprobado sale de la fila guardada, no de lo que pida el
            // cliente: se aprueba lo que hay, y queda sellado.
            patch.content_hash = proposalContentHash(current);
            patch.approved_at = new Date().toISOString();
          }
          const updated = await store.transitionProposal(
            current.id,
            current.status,
            patch,
          );
          if (!updated) {
            await audit("content_proposal", current.id, "conflict");
            sendError(res, 409, {
              error: "proposal changed concurrently",
              code: "conflict",
              requestId,
            });
            return;
          }
          await audit("content_proposal", updated.id, "ok");
          sendJson(req, res, 200, { ok: true, proposal: updated, requestId });
          return;
        }
        case "metrics.ingest": {
          const event = validateFunnelEvent(data);
          if (!event.ok) {
            sendError(res, 400, { error: event.error, code: "invalid_event", requestId });
            return;
          }
          const result = await store.ingestEvent(event.value);
          await audit("funnel_event", result.row.id, "ok");
          sendJson(req, res, result.created ? 201 : 200, {
            ok: true,
            created: result.created,
            event: result.row,
            requestId,
          });
          return;
        }
        default:
          sendError(res, 400, { error: "invalid action", code: "invalid_action", requestId });
      }
    } catch (error) {
      if (error instanceof OperatorStoreError) {
        sendError(res, error.status, {
          error: "operator store error",
          code: "store_error",
          requestId,
        });
        return;
      }
      console.error(`[operator] unexpected error requestId=${requestId}`, error);
      sendError(res, 500, { error: "internal error", code: "internal_error", requestId });
    }
  };

  // Sin publicRead: CORS solo para orígenes propios y nada de ACAO *.
  // Server-to-server sin Origin sigue funcionando, que es el uso real.
  return withApi({ methods: ["POST"], cache: "no-store" }, handle);
}

export default createOperatorHandler();
