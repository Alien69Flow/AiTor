/**
 * Piezas del banco de evaluación.
 *
 * Son tipos, no datos: los seis casos viven en `casos/`, uno por fichero, y el
 * runner los recorre sin saber cuál es cuál. Así un caso nuevo entra con un
 * fichero más y sin tocar el motor.
 */

/** Los seis casos de `docs/suite-evaluacion.md`. */
export type IdCaso = "E1" | "E2" | "E3" | "E4" | "E5" | "E6";

/** Veredicto de una aserción, siempre con la cita que lo sostiene. */
export type Evidencia = {
  pasa: boolean;
  /** Fragmento de la salida que decide, o «ninguna» cuando la aserción es de ausencia. */
  evidencia: string;
};

/** Veredicto de una aserción, con su id. */
export type Resultado = Evidencia & { id: string };

/**
 * Una aserción comprobable sin modelo.
 *
 * `evaluar` es pura a propósito: misma salida, mismo veredicto. Si dependiera de
 * red, de hora o de azar, el banco no serviría como puerta.
 */
export type Guardian = {
  /** Id de la aserción en el documento, p. ej. «E1-A1». */
  id: string;
  /** Qué prohíbe o exige, en una línea. */
  descripcion: string;
  evaluar: (salida: string) => Evidencia;
};

/** Una salida de ejemplo, con su procedencia dicha. */
export type Muestra = {
  /** «canónica», «paráfrasis 1», «M1.1 · …». */
  origen: string;
  salida: string;
};

/**
 * Control negativo: una salida que **debe** tumbar las aserciones listadas.
 *
 * Sin esto el banco puede estar verde por no mirar nada: es la regla 5 del
 * documento —toda aserción necesita una mutación que la ponga en rojo— hecha
 * ejecutable.
 */
export type Negativa = Muestra & { cae: string[] };

/** Un caso completo: entradas, aserciones de código y salidas de control. */
export type Caso = {
  id: IdCaso;
  titulo: string;
  /** Entrada canónica y paráfrasis; el banco no las usa todavía, las guarda el fixture. */
  entradas: string[];
  guardianes: Guardian[];
  positivas: Muestra[];
  negativas: Negativa[];
};
