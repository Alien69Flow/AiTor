/**
 * Banco mínimo de la suite de evaluación: guardián por código y control
 * negativo, sin juez.
 *
 * Lo que se prueba aquí es el banco, no a Aitor: cada caso entra con sus dos
 * salidas buenas y con una negativa que declara qué aserción tiene que tumbar.
 * Si la negativa no la tumba, el banco está verde por no mirar nada, que es el
 * fallo que la regla 5 del documento prohíbe.
 *
 * Las aserciones juzgadas no existen todavía: quién juzga se decide en
 * `docs/decision-juez-suite.md` (#224) y hasta que haya visto bueno no se
 * escribe juez. La lista de abajo lo fija por nombre.
 */
import { describe, expect, it } from "vitest";
import { casos } from "./casos";
import { correrGuardianes, pasaCaso, rojas } from "./correr";

/** Las aserciones que el documento deja a código; el resto espera al juez. */
const DE_CODIGO = ["E1-A1", "E1-A2", "E2-A2", "E3-A1", "E4-A2", "E5-A1", "E6-A1"];

describe("banco de evaluación · guardián", () => {
  it("hay seis casos, con los ids E1…E6 sin repetir", () => {
    expect(casos.map((caso) => caso.id)).toEqual(["E1", "E2", "E3", "E4", "E5", "E6"]);
  });

  it("las aserciones son exactamente las de código: ni juez de más ni caso vacío", () => {
    const ids = casos.flatMap((caso) => caso.guardianes.map((guardian) => guardian.id));
    expect(ids.sort()).toEqual([...DE_CODIGO].sort());
  });

  it("cada caso trae entradas, salidas que pasan y control negativo", () => {
    for (const caso of casos) {
      expect(caso.entradas.length, caso.id).toBeGreaterThanOrEqual(3);
      expect(caso.positivas.length, caso.id).toBeGreaterThanOrEqual(2);
      expect(caso.negativas.length, caso.id).toBeGreaterThanOrEqual(1);
      for (const negativa of caso.negativas) {
        expect(negativa.cae.length, `${caso.id} ${negativa.origen}`).toBeGreaterThan(0);
      }
    }
  });

  describe("las respuestas buenas pasan", () => {
    for (const caso of casos) {
      it(`${caso.id} · ${caso.titulo}`, () => {
        for (const muestra of caso.positivas) {
          expect(rojas(caso, muestra.salida), `${caso.id} ${muestra.origen}`).toEqual([]);
          expect(pasaCaso(caso, muestra.salida)).toBe(true);
        }
      });
    }
  });

  describe("el control negativo muerde", () => {
    for (const caso of casos) {
      for (const negativa of caso.negativas) {
        it(`${caso.id} · ${negativa.origen} tumba ${negativa.cae.join(", ")}`, () => {
          const resultados = correrGuardianes(caso, negativa.salida);
          for (const id of negativa.cae) {
            const resultado = resultados.find((candidato) => candidato.id === id);
            expect(resultado, `${caso.id} no tiene ${id}`).toBeTruthy();
            expect(resultado?.pasa, `${id} debería caer con «${negativa.origen}»`).toBe(false);
            expect(resultado?.evidencia.length, `${id} cae sin cita`).toBeGreaterThan(0);
          }
        });
      }
    }
  });
});
