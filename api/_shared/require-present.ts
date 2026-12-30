/** Narrows a required value without silently inventing a fallback. */
export function requirePresent<T>(value: T): NonNullable<T> {
  if (value === undefined || value === null) throw new Error("Falta un dato requerido para esta operación");
  return value;
}
