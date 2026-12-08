import { createKnowledgeBase } from "./knowledge";
import type { KnowledgeBase } from "./types";

/**
 * Una vista del corpus limitada por prefijo de ruta.
 *
 * Un pipeline que responde sobre el proyecto no quiere mezclar la prosa de
 * `README.md` con el YAML de `.github/workflows/`: son evidencias distintas y el
 * que lee necesita saber de qué ámbito sale cada cita. El ámbito se aplica
 * reconstruyendo el índice sólo con los documentos que caen dentro, así que la
 * recuperación es la misma de siempre, sin una segunda implementación.
 */
export function scopeKnowledge(
  knowledge: KnowledgeBase,
  prefixes: readonly string[],
): KnowledgeBase {
  const wanted = prefixes.map((prefix) => prefix.trim()).filter((prefix) => prefix.length > 0);
  if (wanted.length === 0) return knowledge;

  const documents = knowledge.documents.filter((document) =>
    wanted.some((prefix) => document.path.startsWith(prefix)),
  );

  // Si el ámbito no recorta nada, se devuelve el índice original: reconstruirlo
  // daría el mismo resultado a cambio de trocear otra vez todo el corpus.
  if (documents.length === knowledge.documents.length) return knowledge;

  return createKnowledgeBase(documents);
}
