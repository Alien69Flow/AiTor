/**
 * Runner del banco de evaluación.
 *
 * Entra una salida, sale el veredicto de cada aserción de código del caso. No
 * llama a ningún modelo, no usa red y no decide nada que exija juez: mide el
 * guardián, no a Aitor.
 */
import type { Caso, Resultado } from "./tipos";

/** Veredicto de todas las aserciones del caso para una salida. */
export function correrGuardianes(caso: Caso, salida: string): Resultado[] {
  return caso.guardianes.map((guardian) => ({ id: guardian.id, ...guardian.evaluar(salida) }));
}

/** Aserciones que cayeron, con su cita: lo que se lee cuando algo se pone rojo. */
export function rojas(caso: Caso, salida: string): Resultado[] {
  return correrGuardianes(caso, salida).filter((resultado) => !resultado.pasa);
}
