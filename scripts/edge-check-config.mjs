const constant = (text, name) => {
  const match = text.match(new RegExp(`const ${name}\\s*=\\s*'([^']+)'`));
  return match?.[1];
};
const refOf = (url) => url?.match(/^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/)?.[1];

/**
 * URL y clave publishable siempre del mismo proyecto.
 * Un override de URL sin clave no hereda la clave de .env.local: si el ref
 * coincide con uno de los fallbacks públicos del cliente, usa su pareja.
 */
export function resolveProjectConfig({ processEnv = {}, fileEnv = {}, clientText }) {
  const dataUrl = constant(clientText, "DATA_URL_FALLBACK");
  const dataKey = constant(clientText, "DATA_KEY_FALLBACK");
  const authUrl = constant(clientText, "AUTH_URL_FALLBACK");
  const authKey = constant(clientText, "AUTH_KEY_FALLBACK");
  const url = processEnv.VITE_SUPABASE_URL || fileEnv.VITE_SUPABASE_URL || dataUrl;
  const explicitKey = processEnv.VITE_SUPABASE_PUBLISHABLE_KEY || processEnv.VITE_SUPABASE_ANON_KEY;
  const fileKey = fileEnv.VITE_SUPABASE_PUBLISHABLE_KEY || fileEnv.VITE_SUPABASE_ANON_KEY;
  let key = explicitKey;
  if (!key && refOf(url) === refOf(authUrl)) key = authKey;
  if (!key && refOf(url) === refOf(dataUrl)) key = fileKey || dataKey;
  if (!key && !processEnv.VITE_SUPABASE_URL) key = fileKey;
  if (!url || !key) throw new Error("No encuentro la URL y la clave publishable del mismo proyecto.");
  return { url: url.replace(/\/$/, ""), key };
}
