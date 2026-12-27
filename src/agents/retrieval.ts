import { requirePresent } from "../lib/require-present";
import type { Citation, Passage } from "./types";

/**
 * Recuperación combinada.
 *
 * Dos pasos de un pipeline recuperan por su cuenta y sus citas acaban en el
 * mismo informe. Repetir el mismo trozo dos veces no añade evidencia, así que se
 * funde; y el presupuesto de caracteres se reparte por orden de puntuación para
 * que el recorte sea reproducible y no dependa de en qué orden llegaron las
 * citas.
 */

/** Lo que cuesta separar dos citas al encadenarlas en un texto. */
const SEPARATOR_COST = 2;

/** Dos pasajes del mismo fichero cuyos rangos se cruzan son el mismo trozo. */
export function overlaps(left: Passage, right: Passage): boolean {
  return (
    left.source === right.source &&
    left.startLine <= right.endLine &&
    right.startLine <= left.endLine
  );
}

/** Orden estable: puntuación, luego ruta y luego línea. */
export function sortCitations(citations: readonly Citation[]): Citation[] {
  return [...citations].sort(
    (left, right) =>
      right.score - left.score ||
      left.source.localeCompare(right.source) ||
      left.startLine - right.startLine,
  );
}

/**
 * Funde las citas que se solapan y quedándose, de cada solape, la de más
 * puntuación. Un solape encadenado (A con B, B con C, A sin C) puede quedar en
 * dos citas: es preferible a fundir trozos que no se tocan.
 */
export function mergeCitations(citations: readonly Citation[]): Citation[] {
  const merged: Citation[] = [];

  for (const citation of citations) {
    const index = merged.findIndex((kept) => overlaps(kept, citation));
    if (index === -1) {
      merged.push({ ...citation });
      continue;
    }
    if (citation.score > requirePresent(merged[index]).score) merged[index] = { ...citation };
  }

  return sortCitations(merged);
}

/**
 * Recorta por presupuesto de caracteres respetando el orden recibido. Una cita
 * que no cabe se salta y se prueba con la siguiente: es un tope de espacio, no
 * un corte por la cola.
 */
export function withinBudget(citations: readonly Citation[], maxChars: number): Citation[] {
  if (!Number.isFinite(maxChars) || maxChars <= 0) return [];

  const kept: Citation[] = [];
  let used = 0;

  for (const citation of citations) {
    const cost = citation.text.length + (kept.length > 0 ? SEPARATOR_COST : 0);
    if (used + cost > maxChars) continue;
    kept.push(citation);
    used += cost;
  }

  return kept;
}
