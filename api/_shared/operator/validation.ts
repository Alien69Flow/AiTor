/**
 * Validación de la capa operador Muse↔AiTor (`POST /api/operator`).
 *
 * Todo lo que entra es lista blanca: campos conocidos, enums cerrados y
 * longitudes acotadas. Un campo extra no se ignora en silencio, se rechaza:
 * así un cliente desactualizado se entera en vez de creer que guardó algo.
 *
 * Nada de aquí toca red ni secretos; es lógica pura y se prueba sin montar
 * el handler.
 */

export const LEAD_KINDS = ["investor", "partner", "customer", "community"] as const;
export type LeadKind = (typeof LEAD_KINDS)[number];

export const LEAD_STATUSES = [
  "new",
  "qualified",
  "contacted",
  "in_conversation",
  "won",
  "lost",
  "archived",
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const CONTACT_CHANNELS = ["telegram", "email", "web", "other"] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];

export const PROPOSAL_PLATFORMS = [
  "instagram",
  "facebook",
  "threads",
  "telegram",
  "x",
  "linkedin",
  "youtube",
  "tiktok",
  "discord",
  "other",
] as const;
export type ProposalPlatform = (typeof PROPOSAL_PLATFORMS)[number];

export const PROPOSAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "scheduled",
  "published",
  "expired",
] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

/**
 * Transiciones cerradas de una propuesta. `published`, `rejected` y `expired`
 * son terminales: lo publicado no se «despublica» cambiando una fila, y lo
 * rechazado se vuelve a proponer como propuesta nueva, con su propio hash.
 */
export const PROPOSAL_TRANSITIONS: Record<ProposalStatus, readonly ProposalStatus[]> = {
  pending: ["approved", "rejected", "expired"],
  approved: ["scheduled", "expired"],
  scheduled: ["published", "expired"],
  published: [],
  rejected: [],
  expired: [],
};

export interface LeadInput {
  kind: LeadKind;
  status: LeadStatus;
  source: string;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  display_name: string | null;
  contact_channel: ContactChannel | null;
  contact_value: string | null;
  consent: boolean;
  consent_at: string | null;
  notes: string | null;
  idempotency_key: string;
}

export interface ProposalInput {
  platform: ProposalPlatform;
  body: string;
  media_refs: string[];
  cta: string | null;
  expires_at: string | null;
  idempotency_key: string;
}

export interface FunnelEventInput {
  event: string;
  source: string;
  campaign: string | null;
  entity_type: string | null;
  entity_id: string | null;
  metadata: Record<string, string | number | boolean>;
  idempotency_key: string | null;
}

export interface ListFilter {
  kind?: LeadKind;
  status?: string;
  platform?: ProposalPlatform;
  limit: number;
}

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

const fail = (error: string): Validation<never> => ({ ok: false, error });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Rechaza cualquier campo fuera de la lista blanca. */
function onlyKeys(
  input: Record<string, unknown>,
  allowed: readonly string[],
): string | null {
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) return `campo no permitido: ${key}`;
  }
  return null;
}

function text(
  value: unknown,
  field: string,
  max: number,
  required: boolean,
): Validation<string | null> {
  if (value === undefined || value === null) {
    return required ? fail(`${field} es obligatorio`) : { ok: true, value: null };
  }
  if (typeof value !== "string") return fail(`${field} debe ser texto`);
  const trimmed = value.trim();
  if (required && !trimmed) return fail(`${field} no puede estar vacío`);
  if (trimmed.length > max) return fail(`${field} no puede pasar de ${max} caracteres`);
  return { ok: true, value: trimmed || null };
}

function enumValue<T extends string>(
  value: unknown,
  field: string,
  allowed: readonly T[],
  fallback?: T,
): Validation<T> {
  if (value === undefined || value === null) {
    return fallback !== undefined
      ? { ok: true, value: fallback }
      : fail(`${field} es obligatorio`);
  }
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    return fail(`${field} debe ser uno de: ${allowed.join(", ")}`);
  }
  return { ok: true, value: value as T };
}

function optionalEnum<T extends string>(
  value: unknown,
  field: string,
  allowed: readonly T[],
): Validation<T | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  return enumValue(value, field, allowed);
}

/** Clave de idempotencia: la pone el cliente y es estable entre reintentos. */
function idempotencyKey(value: unknown, required: boolean): Validation<string | null> {
  const parsed = text(value, "idempotency_key", 128, required);
  if (!parsed.ok) return parsed;
  if (parsed.value !== null && !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(parsed.value)) {
    return fail("idempotency_key solo admite letras, dígitos y . _ : -");
  }
  return parsed;
}

function isoDate(value: unknown, field: string): Validation<string | null> {
  const parsed = text(value, field, 40, false);
  if (!parsed.ok || parsed.value === null) return parsed;
  const date = new Date(parsed.value);
  if (Number.isNaN(date.getTime())) return fail(`${field} debe ser una fecha ISO válida`);
  return { ok: true, value: date.toISOString() };
}

export function validateLead(input: unknown): Validation<LeadInput> {
  if (!isRecord(input)) return fail("lead debe ser un objeto");
  const extra = onlyKeys(input, [
    "kind", "status", "source", "utm_source", "utm_medium", "utm_campaign",
    "utm_content", "display_name", "contact_channel", "contact_value",
    "consent", "consent_at", "notes", "idempotency_key",
  ]);
  if (extra) return fail(extra);

  const kind = enumValue(input.kind, "kind", LEAD_KINDS);
  if (!kind.ok) return kind;
  const status = enumValue(input.status, "status", LEAD_STATUSES, "new");
  if (!status.ok) return status;
  const source = text(input.source, "source", 80, true);
  if (!source.ok || source.value === null) return fail("source es obligatorio");
  const channel = optionalEnum(input.contact_channel, "contact_channel", CONTACT_CHANNELS);
  if (!channel.ok) return channel;
  const contact = text(input.contact_value, "contact_value", 200, false);
  if (!contact.ok) return contact;

  // Minimización: sin consentimiento no se guarda forma de contacto. El lead
  // puede existir como señal agregada, pero no como dato personal accionable.
  const consent = input.consent === true;
  if (input.consent !== undefined && typeof input.consent !== "boolean") {
    return fail("consent debe ser booleano");
  }
  if (contact.value !== null && !consent) {
    return fail("contact_value exige consent=true");
  }
  if (contact.value !== null && channel.value === null) {
    return fail("contact_value exige contact_channel");
  }

  const fields = {
    utm_source: text(input.utm_source, "utm_source", 80, false),
    utm_medium: text(input.utm_medium, "utm_medium", 80, false),
    utm_campaign: text(input.utm_campaign, "utm_campaign", 120, false),
    utm_content: text(input.utm_content, "utm_content", 120, false),
    display_name: text(input.display_name, "display_name", 120, false),
    notes: text(input.notes, "notes", 2_000, false),
    consent_at: isoDate(input.consent_at, "consent_at"),
    idempotency_key: idempotencyKey(input.idempotency_key, true),
  };
  for (const parsed of Object.values(fields)) if (!parsed.ok) return parsed;
  if (fields.idempotency_key.ok && fields.idempotency_key.value === null) {
    return fail("idempotency_key es obligatorio");
  }

  return {
    ok: true,
    value: {
      kind: kind.value,
      status: status.value,
      source: source.value,
      utm_source: fields.utm_source.ok ? fields.utm_source.value : null,
      utm_medium: fields.utm_medium.ok ? fields.utm_medium.value : null,
      utm_campaign: fields.utm_campaign.ok ? fields.utm_campaign.value : null,
      utm_content: fields.utm_content.ok ? fields.utm_content.value : null,
      display_name: fields.display_name.ok ? fields.display_name.value : null,
      contact_channel: channel.value,
      contact_value: contact.value,
      consent,
      consent_at: fields.consent_at.ok ? fields.consent_at.value : null,
      notes: fields.notes.ok ? fields.notes.value : null,
      idempotency_key: fields.idempotency_key.ok
        ? (fields.idempotency_key.value as string)
        : "",
    },
  };
}

export function validateProposal(input: unknown): Validation<ProposalInput> {
  if (!isRecord(input)) return fail("proposal debe ser un objeto");
  const extra = onlyKeys(input, [
    "platform", "body", "media_refs", "cta", "expires_at", "idempotency_key",
  ]);
  if (extra) return fail(extra);

  const platform = enumValue(input.platform, "platform", PROPOSAL_PLATFORMS);
  if (!platform.ok) return platform;
  const body = text(input.body, "body", 4_000, true);
  if (!body.ok || body.value === null) return fail("body es obligatorio");
  const cta = text(input.cta, "cta", 300, false);
  if (!cta.ok) return cta;
  const expires = isoDate(input.expires_at, "expires_at");
  if (!expires.ok) return expires;
  if (expires.value !== null && new Date(expires.value).getTime() <= Date.now()) {
    return fail("expires_at debe estar en el futuro");
  }
  const key = idempotencyKey(input.idempotency_key, true);
  if (!key.ok || key.value === null) return fail("idempotency_key es obligatorio");

  const mediaRefs: string[] = [];
  if (input.media_refs !== undefined) {
    if (!Array.isArray(input.media_refs) || input.media_refs.length > 10) {
      return fail("media_refs debe ser una lista de hasta 10 referencias");
    }
    for (const ref of input.media_refs) {
      if (typeof ref !== "string" || ref.trim().length === 0 || ref.length > 500) {
        return fail("cada media_ref debe ser texto de hasta 500 caracteres");
      }
      // Solo HTTPS: una referencia javascript:/data: en una propuesta que luego
      // se publica es una inyección esperando turno.
      let url: URL;
      try {
        url = new URL(ref.trim());
      } catch {
        return fail("cada media_ref debe ser una URL válida");
      }
      if (url.protocol !== "https:") return fail("media_refs solo admite URLs https");
      mediaRefs.push(ref.trim());
    }
  }

  return {
    ok: true,
    value: {
      platform: platform.value,
      body: body.value,
      media_refs: mediaRefs,
      cta: cta.value,
      expires_at: expires.value,
      idempotency_key: key.value,
    },
  };
}

export function validateTransition(
  input: unknown,
): Validation<{ id: string; to: ProposalStatus }> {
  if (!isRecord(input)) return fail("transition debe ser un objeto");
  const extra = onlyKeys(input, ["id", "to"]);
  if (extra) return fail(extra);
  const id = text(input.id, "id", 64, true);
  if (!id.ok || id.value === null) return fail("id es obligatorio");
  if (!/^[0-9a-fA-F-]{36}$/.test(id.value)) return fail("id debe ser un UUID");
  const to = enumValue(input.to, "to", PROPOSAL_STATUSES);
  if (!to.ok) return to;
  return { ok: true, value: { id: id.value, to: to.value } };
}

const EVENT_NAME = /^[a-z][a-z0-9_.-]{1,63}$/;

export function validateFunnelEvent(input: unknown): Validation<FunnelEventInput> {
  if (!isRecord(input)) return fail("event debe ser un objeto");
  const extra = onlyKeys(input, [
    "event", "source", "campaign", "entity_type", "entity_id", "metadata",
    "idempotency_key",
  ]);
  if (extra) return fail(extra);

  const event = text(input.event, "event", 64, true);
  if (!event.ok || event.value === null) return fail("event es obligatorio");
  if (!EVENT_NAME.test(event.value)) {
    return fail("event debe ser minúsculas con dígitos y _ . -");
  }
  const source = text(input.source, "source", 80, true);
  if (!source.ok || source.value === null) return fail("source es obligatorio");
  const campaign = text(input.campaign, "campaign", 120, false);
  if (!campaign.ok) return campaign;
  const entityType = text(input.entity_type, "entity_type", 40, false);
  if (!entityType.ok) return entityType;
  const entityId = text(input.entity_id, "entity_id", 128, false);
  if (!entityId.ok) return entityId;
  const key = idempotencyKey(input.idempotency_key, false);
  if (!key.ok) return key;

  // Metadata acotada y plana: métricas, no un cajón donde volcar notas,
  // contactos ni secretos por la puerta de atrás.
  const metadata: Record<string, string | number | boolean> = {};
  if (input.metadata !== undefined) {
    if (!isRecord(input.metadata)) return fail("metadata debe ser un objeto plano");
    const entries = Object.entries(input.metadata);
    if (entries.length > 20) return fail("metadata admite hasta 20 claves");
    for (const [name, value] of entries) {
      if (!/^[a-z][a-z0-9_]{0,39}$/.test(name)) {
        return fail(`clave de metadata no válida: ${name}`);
      }
      if (typeof value === "string") {
        if (value.length > 200) return fail(`metadata.${name} pasa de 200 caracteres`);
        metadata[name] = value;
      } else if (typeof value === "number" && Number.isFinite(value)) {
        metadata[name] = value;
      } else if (typeof value === "boolean") {
        metadata[name] = value;
      } else {
        return fail(`metadata.${name} debe ser texto, número o booleano`);
      }
    }
  }

  return {
    ok: true,
    value: {
      event: event.value,
      source: source.value,
      campaign: campaign.value,
      entity_type: entityType.value,
      entity_id: entityId.value,
      metadata,
      idempotency_key: key.value,
    },
  };
}

export function validateListFilter(
  input: unknown,
  kind: "leads" | "proposals",
): Validation<ListFilter> {
  const data = input === undefined ? {} : input;
  if (!isRecord(data)) return fail("filter debe ser un objeto");
  const allowed =
    kind === "leads" ? ["kind", "status", "limit"] : ["platform", "status", "limit"];
  const extra = onlyKeys(data, allowed);
  if (extra) return fail(extra);

  let limit = 25;
  if (data.limit !== undefined) {
    if (
      typeof data.limit !== "number" ||
      !Number.isInteger(data.limit) ||
      data.limit < 1 ||
      data.limit > 50
    ) {
      return fail("limit debe ser un entero entre 1 y 50");
    }
    limit = data.limit;
  }

  if (kind === "leads") {
    const leadKind = optionalEnum(data.kind, "kind", LEAD_KINDS);
    if (!leadKind.ok) return leadKind;
    const status = optionalEnum(data.status, "status", LEAD_STATUSES);
    if (!status.ok) return status;
    return {
      ok: true,
      value: {
        ...(leadKind.value ? { kind: leadKind.value } : {}),
        ...(status.value ? { status: status.value } : {}),
        limit,
      },
    };
  }

  const platform = optionalEnum(data.platform, "platform", PROPOSAL_PLATFORMS);
  if (!platform.ok) return platform;
  const status = optionalEnum(data.status, "status", PROPOSAL_STATUSES);
  if (!status.ok) return status;
  return {
    ok: true,
    value: {
      ...(platform.value ? { platform: platform.value } : {}),
      ...(status.value ? { status: status.value } : {}),
      limit,
    },
  };
}
