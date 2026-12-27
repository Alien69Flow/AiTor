import { requirePresent } from "../lib/require-present";
import type { Citation, KnowledgeBase, Passage, ProjectDocument } from "./types";

/**
 * Recuperación léxica sobre documentos del propio proyecto.
 *
 * No había motor de recuperación en el stack, y para citar documentación de un
 * repositorio concreto no hace falta: trocear por líneas y puntuar por términos
 * es determinista, no gasta red y se puede afirmar en un test. Si algún día
 * entra un índice vectorial, este módulo es el único que habría que sustituir.
 */

/** Líneas por pasaje: una idea entera, y la cita sigue siendo legible. */
export const CHUNK_LINES = 12;

/** Solape entre pasajes consecutivos para no cortar una frase en el borde. */
export const CHUNK_OVERLAP = 2;

/**
 * Palabras que no distinguen nada. Sin esto, «¿qué es …?» puntúa igual en todos
 * los documentos y la cita acabaría siendo la primera del índice.
 */
const STOP_WORDS = new Set([
  "que",
  "los",
  "las",
  "del",
  "una",
  "unos",
  "unas",
  "por",
  "para",
  "con",
  "como",
  "este",
  "esta",
  "estos",
  "estas",
  "sobre",
  "entre",
  "cuando",
  "donde",
  "porque",
  "sino",
  "muy",
  "mas",
  "sus",
  "les",
  "pero",
  "todo",
  "toda",
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "what",
  "how",
  "are",
  "was",
  "were",
]);

/** Minúsculas y sin acentos: «Kp» y «kp» son el mismo término al buscar. */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function tokenize(text: string): string[] {
  return normalize(text)
    .split(/[^a-z0-9_.]+/)
    .filter((token) => token.length > 2 && !STOP_WORDS.has(token));
}

const flatten = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(" ");

export function chunkDocument(document: ProjectDocument): Passage[] {
  const lines = document.text.split("\n");
  const step = Math.max(1, CHUNK_LINES - CHUNK_OVERLAP);
  const passages: Passage[] = [];

  for (let start = 0; start < lines.length; start += step) {
    const end = Math.min(lines.length, start + CHUNK_LINES);
    const text = lines.slice(start, end).join("\n").trim();
    if (text.length > 0) {
      passages.push({ source: document.path, startLine: start + 1, endLine: end, text });
    }
    if (end >= lines.length) break;
  }

  return passages;
}

const countOccurrences = (haystack: string, needle: string): number => {
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
};

export function createKnowledgeBase(documents: ProjectDocument[]): KnowledgeBase {
  const passages = documents.flatMap((document) => chunkDocument(document));
  const haystacks = passages.map((passage) => flatten(normalize(passage.text)));

  const retrieve = (question: string, limit = 3): Citation[] => {
    const terms = [...new Set(tokenize(question))];
    if (terms.length === 0 || passages.length === 0) return [];

    const scored: Citation[] = [];
    for (let index = 0; index < passages.length; index += 1) {
      const haystack = haystacks[index];
      let score = 0;
      for (const term of terms) {
        const occurrences = countOccurrences(requirePresent(haystack), term);
        if (occurrences === 0) continue;
        const documentFrequency = haystacks.filter((candidate) => candidate.includes(term)).length;
        // tf·idf suave: repetir el término pesa, pero no tanto como para que un
        // fichero largo gane siempre por tamaño.
        score += (1 + Math.log(occurrences)) * Math.log(1 + haystacks.length / documentFrequency);
      }
      if (score > 0) scored.push({ ...requirePresent(passages[index]), score: Number(score.toFixed(6)) });
    }

    scored.sort(
      (a, b) => b.score - a.score || a.source.localeCompare(b.source) || a.startLine - b.startLine,
    );
    return scored.slice(0, limit);
  };

  return { documents, retrieve };
}
