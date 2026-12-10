import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createHash, createVerify } from "node:crypto";
import { splitForTelegram, stripTelegramHtml, toTelegramHtml } from "./_shared/telegram-format.js";

/**
 * `POST /api/manus-callback` — Manus avisa aquí de que una tarea terminó.
 *
 * Lo que cambia respecto de la versión anterior:
 *
 *  - **La autenticación es la firma de Manus, no una cabecera inventada.**
 *    Antes se exigía `x-manus-webhook-secret`, que Manus no manda: según su
 *    documentación firma cada entrega con RSA-SHA256 y deja la firma en
 *    `X-Webhook-Signature`, con el instante en `X-Webhook-Timestamp`. Con la
 *    cabecera anterior toda entrega real habría dado 401.
 *  - **Se manda en HTML**, con el mismo formateo y el mismo troceado que el
 *    webhook del bot (`api/_shared/telegram-format.ts`), y si Telegram responde
 *    400 se reenvía el trozo sin formato en vez de perderlo.
 *  - **Se mira la respuesta de Telegram** y se registra; antes era
 *    fire-and-forget y un 400 dejaba al usuario sin resultado y el log limpio.
 */

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const MANUS_API_KEY = process.env.MANUS_API_KEY;
const TELEGRAM_API = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN ?? ""}`;

/** Lo firmado tiene que ser reciente: 5 minutos, como pide Manus. */
const MAX_SIGNATURE_AGE_SECONDS = 300;
/** Caché de la clave pública: cambia rara vez y pedirla por entrega suma latencia. */
const PUBLIC_KEY_TTL_MS = 60 * 60 * 1000;

let cachedPublicKey: { pem: string; at: number } | null = null;

function headerValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

/**
 * Clave pública de Manus, en PEM.
 *
 * Manda `MANUS_PUBLIC_KEY` si está; si no, se pide a `webhook.publicKey` con la
 * API key y se guarda una hora. El PEM se puede pegar con `\n` literales.
 */
async function getManusPublicKey(): Promise<string | null> {
  const fromEnv = process.env.MANUS_PUBLIC_KEY?.replace(/\\n/g, "\n").trim();
  if (fromEnv) return fromEnv;
  if (cachedPublicKey && Date.now() - cachedPublicKey.at < PUBLIC_KEY_TTL_MS) {
    return cachedPublicKey.pem;
  }
  if (!MANUS_API_KEY) return null;
  try {
    const response = await fetch("https://api.manus.ai/v2/webhook.publicKey", {
      headers: { "x-manus-api-key": MANUS_API_KEY },
    });
    const data = (await response.json()) as { ok?: boolean; public_key?: string };
    if (data.ok && typeof data.public_key === "string" && data.public_key.includes("BEGIN PUBLIC KEY")) {
      cachedPublicKey = { pem: data.public_key, at: Date.now() };
      return data.public_key;
    }
    console.error("[manus] webhook.publicKey sin clave", response.status);
    return null;
  } catch (error) {
    console.error("[manus] no se pudo pedir la clave pública", error);
    return null;
  }
}

/**
 * Comprueba la firma de una entrega.
 *
 * `rawBody` tiene que ser el cuerpo tal cual llegó. Vercel ya lo parsea a
 * objeto, así que se reconstruye con `JSON.stringify`; eso casa byte a byte si
 * el emisor usa JSON compacto, que es lo normal en un webhook.
 */
async function verifyManusSignature(
  req: VercelRequest,
  rawBody: string,
): Promise<{ ok: boolean; reason: string }> {
  const signature = headerValue(req.headers["x-webhook-signature"]);
  const timestamp = headerValue(req.headers["x-webhook-timestamp"]);
  if (!signature || !timestamp) return { ok: false, reason: "sin cabeceras de firma" };

  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) return { ok: false, reason: "timestamp no numérico" };
  if (Math.abs(Math.floor(Date.now() / 1000) - seconds) > MAX_SIGNATURE_AGE_SECONDS) {
    return { ok: false, reason: "fuera de la ventana de 5 minutos" };
  }

  const pem = await getManusPublicKey();
  if (!pem) return { ok: false, reason: "sin clave pública de Manus" };

  const host = headerValue(req.headers.host) ?? "aitor.alienflow.space";
  const url = `https://${host}${req.url ?? "/api/manus-callback"}`;
  const digest = createHash("sha256").update(rawBody).digest("hex");
  const signed = `${timestamp}.${url}.${digest}`;

  try {
    const verifier = createVerify("RSA-SHA256");
    verifier.update(signed);
    verifier.end();
    const valid = verifier.verify(pem, signature, "base64");
    return { ok: valid, reason: valid ? "firma válida" : "la firma no coincide" };
  } catch (error) {
    return { ok: false, reason: `no se pudo verificar: ${(error as Error).message}` };
  }
}

function postMessage(chatId: number, text: string, parseMode?: "HTML") {
  return fetch(`${TELEGRAM_API}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      ...(parseMode ? { parse_mode: parseMode } : {}),
    }),
  });
}

/**
 * Manda el texto como lo haría el bot: Markdown a HTML, trozos por párrafo y
 * reintento sin formato si Telegram rechaza el primero.
 */
async function sendTelegramMessage(chatId: number, markdown: string): Promise<void> {
  if (!TELEGRAM_BOT_TOKEN) {
    console.error("[manus] TELEGRAM_BOT_TOKEN no configurado: no hay a quién avisar");
    return;
  }
  for (const part of splitForTelegram(markdown, 3800)) {
    const formatted = toTelegramHtml(part);
    let response = await postMessage(chatId, formatted, "HTML");
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error("[manus] sendMessage rechazado", response.status, detail.slice(0, 300));
      if (response.status === 400) {
        response = await postMessage(chatId, stripTelegramHtml(formatted));
        if (!response.ok) {
          const retryDetail = await response.text().catch(() => "");
          console.error(
            "[manus] el reintento sin parse_mode también falló",
            response.status,
            retryDetail.slice(0, 300),
          );
        }
      }
    }
  }
}

/** El `chat_id` viaja dentro del primer mensaje de la tarea, no en el aviso. */
async function getChatIdFromTask(taskId: string): Promise<number | null> {
  if (!MANUS_API_KEY) return null;
  try {
    const response = await fetch(
      `https://api.manus.ai/v2/task.listMessages?task_id=${taskId}&order=asc&limit=1`,
      { headers: { "x-manus-api-key": MANUS_API_KEY } },
    );
    const data = await response.json();
    if (data.ok && Array.isArray(data.data)) {
      for (const event of data.data) {
        if (event.type === "user_message" && event.user_message?.content) {
          const match = String(event.user_message.content).match(/\[TELEGRAM_CHAT_ID:(\d+)\]/);
          if (match) return parseInt(match[1], 10);
        }
      }
    }
    return null;
  } catch (error) {
    console.error("Error fetching task messages:", error);
    return null;
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === "GET") {
    return res.status(200).json({
      ok: true,
      service: "manus-callback",
      telegramConfigured: Boolean(TELEGRAM_BOT_TOKEN),
      manusConfigured: Boolean(MANUS_API_KEY),
      signature: "RSA-SHA256 (X-Webhook-Signature + X-Webhook-Timestamp)",
    });
  }
  if (req.method !== "POST") {
    return res.status(405).send("Method Not Allowed");
  }

  const rawBody = typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {});
  let body: unknown = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).send("Bad Request");
    }
  }

  const payload = (body && typeof body === "object" ? body : {}) as {
    event_type?: string;
    task_detail?: {
      task_id?: string;
      message?: string;
      stop_reason?: string;
      attachments?: { file_name?: string; url?: string }[];
    };
  };

  const eventType = payload.event_type ?? null;
  const task = payload.task_detail;

  // La petición de prueba de Manus y los eventos que no cierran una tarea se
  // acusan con 200: es lo que enseña el panel al guardar la URL.
  if (eventType !== "task_stopped" || !task?.task_id) {
    return res.status(200).json({ ok: true, ignored: eventType });
  }

  const signature = await verifyManusSignature(req, rawBody);
  if (!signature.ok) {
    // Cerrado por defecto: sin firma válida no se gastan mensajes. Si el fallo
    // es no tener la clave pública, se responde 503 para que Manus reintente.
    const noKey = signature.reason === "sin clave pública de Manus";
    console.error("[manus] entrega rechazada:", signature.reason);
    return res
      .status(noKey ? 503 : 401)
      .json({ ok: false, error: noKey ? "public_key_unavailable" : "invalid_signature" });
  }

  try {
    const { task_id: taskId, message, stop_reason: stopReason, attachments } = task;
    console.log(`Manus webhook received: ${eventType}, task: ${taskId}`);
    const chatId = await getChatIdFromTask(taskId!);
    if (!chatId) {
      console.log(`No se pudo encontrar chat_id para task ${taskId}`);
      return res.status(200).send("OK");
    }

    if (stopReason === "finish" && message) {
      let resultText = `✅ **Resultado de Manus AI:**\n\n${message}`;
      if (attachments && attachments.length > 0) {
        resultText += "\n\n📎 **Archivos adjuntos:**";
        for (const att of attachments) {
          resultText += `\n• [${att.file_name}](${att.url})`;
        }
      }
      await sendTelegramMessage(chatId, resultText);
    } else if (stopReason === "ask" && message) {
      await sendTelegramMessage(
        chatId,
        `🤔 **Manus AI necesita más información:**\n\n${message}\n\n_Responde con /manus seguido de tu respuesta._`,
      );
    }
    return res.status(200).send("OK");
  } catch (error) {
    console.error("Error processing Manus callback:", error);
    // 200 igual: el fallo es nuestro y reintentar la entrega no lo arregla.
    return res.status(200).send("OK");
  }
}
