/**
 * Formato de los mensajes de Telegram, compartido.
 *
 * Vive en `_shared/` porque lo usan dos rutas: `api/telegram-webhook.ts` (lo que
 * contesta el modelo) y `api/manus-callback.ts` (el resultado de una tarea de
 * Manus). El callback mandaba con `parse_mode: "Markdown"` legacy y cortaba a
 * lo bruto cada 4000 caracteres: un `*` suelto o un bloque ``` sin cerrar en la
 * respuesta de Manus daba 400 y el usuario se quedaba sin el resultado.
 *
 * La implementación es la del webhook, tal cual: se escapa el HTML primero y
 * se convierte después el Markdown que escribe el modelo.
 */

/** Convierte el markdown del modelo al HTML que Telegram acepta. */
export function toTelegramHtml(markdown: string): string {
  let out = markdown
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  out = out.replace(
    /```[a-zA-Z0-9_+-]*\n?([\s\S]*?)(?:```|$)/g,
    (_match, code: string) => `<pre>${code.replace(/\n$/, "")}</pre>`,
  );
  out = out.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
  out = out.replace(/__([^_\n]+)__/g, "<b>$1</b>");
  // Cursiva sólo cuando el asterisco abre palabra: así no se come el de `2*3*4`.
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<i>$2</i>");
  out = out.replace(/(^|[\s(])_([^_\n]+)_/g, "$1<i>$2</i>");
  out = out.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>');
  out = out.replace(/^#{1,6}\s+(.+)$/gm, "<b>$1</b>");
  return out;
}

/**
 * Trozos de como mucho `maxLen`, cortando por párrafos y no por caracteres.
 *
 * Telegram rechaza más de 4096 por mensaje. Cortar a lo bruto partía bloques de
 * código por la mitad y dejaba un `<pre>` abierto en un trozo y cerrado en el
 * siguiente.
 */
export function splitForTelegram(text: string, maxLen = 3800): string[] {
  if (text.length <= maxLen) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > maxLen) {
    const window = rest.slice(0, maxLen);
    const candidates = [window.lastIndexOf("\n\n"), window.lastIndexOf("\n"), window.lastIndexOf(" ")];
    const cut = candidates.find((index) => index > maxLen * 0.4) ?? maxLen;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Quita las etiquetas para el reintento sin formato. */
export function stripTelegramHtml(html: string): string {
  return html.replace(/<[^>]+>/g, "");
}
