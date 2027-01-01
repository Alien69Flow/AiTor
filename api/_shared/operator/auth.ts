/**
 * Autenticación de la capa operador: una sola clave, alcance mínimo.
 *
 * `MUSE_OPERATOR_KEY` es revocable y separada de todo lo demás: no es
 * `OPERATOR_KEY` (salud/diagnóstico), no es la service role de Supabase, no
 * es el token de Telegram ni la clave de Gemini. Si se filtra, se rota esta
 * y el resto del sistema ni se entera.
 *
 * Fail-closed en los tres casos que importan: sin variable, con un
 * placeholder de ejemplo, o con una clave demasiado corta para ser un
 * secreto de verdad. La respuesta al cliente es siempre el mismo 401
 * genérico: distinguir «no configurada» de «incorrecta» regala información.
 */
import { scryptSync, timingSafeEqual } from "crypto";

/** Mínimo para que la clave sea un secreto y no una contraseña de juguete. */
export const MIN_OPERATOR_KEY_LENGTH = 32;

const PLACEHOLDER_PATTERNS = [
  /placeholder/i,
  /tu[_-]?clave/i,
  /your[_-]?key/i,
  /change[_-]?me/i,
  /example/i,
  /^<.*>$/,
  /^x+$/i,
  /^\*+$/,
];

/** `true` si el valor tiene pinta de ejemplo sin rellenar. */
export function isPlaceholderKey(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/** La clave configurada, o "" si falta, es placeholder o es demasiado corta. */
export function configuredOperatorKey(
  env: Record<string, string | undefined> = process.env,
): string {
  const value = (env.MUSE_OPERATOR_KEY || "").trim();
  if (value.length < MIN_OPERATOR_KEY_LENGTH || isPlaceholderKey(value)) return "";
  return value;
}

export function isOperatorConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return configuredOperatorKey(env) !== "";
}

/**
 * Comparación en tiempo constante con scrypt (KDF lento reconocido):
 * `timingSafeEqual` exige la misma longitud, y comparar longitudes primero
 * filtraría el tamaño de la clave por el tiempo de respuesta. No se almacena
 * ningún hash; la sal es un dominio fijo de la aplicación y la ruta del
 * operador ya limita a 60 peticiones/minuto antes de autenticar, así que el
 * coste deliberado no se convierte en una vía de denegación de servicio.
 */
export function safeKeyEqual(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const salt = "aitor-operator-key-v1";
  const a = scryptSync(provided, salt, 32, { N: 16384, r: 8, p: 1 });
  const b = scryptSync(expected, salt, 32, { N: 16384, r: 8, p: 1 });
  return timingSafeEqual(a, b);
}

/** Autoriza una petición por su cabecera `x-api-key`. Sin clave válida, no. */
export function isAuthorizedOperator(
  provided: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const expected = configuredOperatorKey(env);
  if (!expected) return false;
  return safeKeyEqual(provided.trim(), expected);
}
