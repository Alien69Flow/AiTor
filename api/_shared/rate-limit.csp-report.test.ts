import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { __resetRateLimitMemoryForTest, checkRateLimit } from "./rate-limit";
import { isRedisConfigured } from "./redis";

/**
 * El techo del contador compartido con la política que el cuerpo de la #168
 * atribuye al colector CSP: 120 peticiones por minuto desde la misma IP, en una
 * ventana de 60 s.
 *
 * Qué fija y qué no. Fija `api/_shared/rate-limit.ts`: que la 121 corta con 429
 * y `Retry-After`, y que la ventana caduca al minuto. NO fija el colector: la
 * política está escrita aquí, no leída de `api/csp-report.ts`, así que si el
 * handler cambiara su límite esto seguiría en verde. El número sólo queda atado
 * al handler por la suite de contrato, que entra por el endpoint; si esa suite
 * no existe, el 120 de este fichero es el 120 de un documento y de aquí.
 *
 * La clave por IP —y no por User-Agent— se prueba en `rate-limit.test.ts` con
 * `limit: 1`; no se repite aquí, y por eso este fichero no vuelve a agotar un
 * cubo para comparar dos IPs.
 */

const COLECTOR = { name: "csp-report", limit: 120, windowSec: 60 };

/** Una llamada con su `res` propio: el contador vive en el módulo, la respuesta no. */
async function call(ip: string) {
  const headers: Record<string, string> = {};

  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    setHeader(name: string, value: string | number | string[]) {
      headers[name.toLowerCase()] = String(value);
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
    end() {
      return res;
    },
  };

  const allowed = await checkRateLimit(
    { method: "POST", headers: { "x-vercel-forwarded-for": ip } },
    res,
    COLECTOR,
  );

  return { allowed, status: res.statusCode, headers, body: res.body };
}

describe("contador con el techo del colector: 120 por minuto y por IP", () => {
  beforeAll(() => {
    // Con Upstash configurado esto mediría otro contador; mejor enterarse que
    // creer que se probó el de memoria.
    expect(isRedisConfigured(), "esta prueba necesita el contador en memoria").toBe(false);
  });

  beforeEach(() => {
    __resetRateLimitMemoryForTest();
  });

  it("las 120 primeras pasan y la 121 responde 429", async () => {
    for (let i = 1; i <= 120; i += 1) {
      const respuesta = await call("203.0.113.7");
      expect(respuesta.allowed, `la petición ${i} tenía que pasar`).toBe(true);
      // El borde, por los dos lados: la 119ª deja una y la 120ª deja cero, así
      // que el techo es 120 y no 119 ni 121.
      if (i === 119) expect(respuesta.headers["ratelimit-remaining"]).toBe("1");
      if (i === 120) expect(respuesta.headers["ratelimit-remaining"]).toBe("0");
    }

    const bloqueada = await call("203.0.113.7");
    expect(bloqueada.allowed).toBe(false);
    expect(bloqueada.status).toBe(429);
    expect(bloqueada.body).toMatchObject({ error: "too many requests", policy: "csp-report" });
    // Un 429 sin `Retry-After` obliga al cliente a adivinar cuándo volver.
    expect(Number(bloqueada.headers["retry-after"])).toBeGreaterThanOrEqual(1);
  });

  it("la ventana es de 60 s: al minuto siguiente se vuelve a entrar", async () => {
    // Reloj propio en vez de esperar: `memoryDecision` sólo mira `Date.now()`.
    let ahora = 1_764_000_000_000;
    const reloj = vi.spyOn(Date, "now").mockImplementation(() => ahora);
    try {
      for (let i = 1; i <= 121; i += 1) await call("203.0.113.7");
      expect((await call("203.0.113.7")).status).toBe(429);

      ahora += 60_000;
      const despues = await call("203.0.113.7");
      expect(despues.allowed).toBe(true);
      expect(despues.headers["ratelimit-remaining"]).toBe("119");
    } finally {
      reloj.mockRestore();
    }
  });
});
