import { describe, expect, it } from "vitest";

// Temporal, sólo en `tmp/tests-include-ciego`. Pasa si alguien lo ejecuta: con
// el `include` acotado a `tests/api/**`, vive en disco y no lo corre nadie, así
// que la suite queda verde y el hueco sólo se ve comparando con el disco.
describe("zz prueba ciega", () => {
  it("pasa si alguien lo ejecuta", () => {
    expect(1 + 1).toBe(2);
  });
});
