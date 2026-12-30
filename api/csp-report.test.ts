import { describe, expect, it, vi } from "vitest";
import handler, { parseReports } from "./_shared/handlers/csp-report";

describe("parseReports", () => {
  it("lee el formato legacy de report-uri (application/csp-report)", () => {
    const [report] = parseReports({
      "csp-report": {
        "document-uri": "https://aitor.alienflow.space/",
        "blocked-uri": "https://cdn.example/x.js?v=7",
        "effective-directive": "script-src-elem",
        disposition: "report",
      },
    });

    expect(report).toMatchObject({
      directive: "script-src-elem",
      // Del bloqueado queda el origen: la ruta y la query no llegan al log.
      blocked: "https://cdn.example",
      // Del documento sólo queda el origen: ni ruta, ni query, ni fragmento.
      document: "https://aitor.alienflow.space",
      disposition: "report",
    });
  });

  it("lee el formato de la Reporting API (lista con type y body)", () => {
    const reports = parseReports([
      {
        type: "csp-violation",
        body: {
          documentURL: "https://aitor.alienflow.space/",
          blockedURL: "https://pnyigikagdxqaogbiift.supabase.co/rest/v1",
          effectiveDirective: "connect-src",
          disposition: "report",
        },
      },
    ]);

    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      directive: "connect-src",
      blocked: "https://pnyigikagdxqaogbiift.supabase.co",
    });
  });

  it("cae a violated-directive cuando el navegador no manda effective", () => {
    const [report] = parseReports({
      "blocked-uri": "wss://relay.walletconnect.com",
      "violated-directive": "connect-src",
    });

    expect(report).toMatchObject({ directive: "connect-src", blocked: "wss://relay.walletconnect.com" });
  });

  it("descarta lo que no es un informe, sin lanzar", () => {
    const notReports: unknown[] = [
      {},
      { type: "deprecation" },
      { type: "csp-violation" },
      // Un documento solo no dice qué origen falta: no se registra.
      { "document-uri": "https://aitor.alienflow.space/" },
      null,
      "texto",
      42,
    ];

    for (const payload of notReports) expect(parseReports(payload)).toEqual([]);
  });

  it("corta en el tope de informes por petición", () => {
    const entries = Array.from({ length: 50 }, () => ({ type: "csp-violation", body: { effectiveDirective: "img-src" } }));

    expect(parseReports(entries)).toHaveLength(20);
  });

  it("sanea los campos: sin saltos de línea, sin secretos en el documento y con tope", () => {
    const [withControl, withToken, longDirective] = parseReports([
      { "csp-report": { "effective-directive": "img-src", "blocked-uri": "https://x.example/a.png\n[csp-report] directive=fake blocked=fake" } },
      {
        "csp-report": {
          "effective-directive": "img-src",
          "blocked-uri": "https://x.example/a.png",
          "document-uri": "https://aitor.alienflow.space/auth/callback/abc123?token=secreto#access_token=mala",
        },
      },
      // Un valor sin esquema no se puede recortar a origen: ahí manda el tope.
      { "csp-report": { "effective-directive": `img-src${"a".repeat(1000)}`, "blocked-uri": "inline" } },
    ]);

    // Un `\n` en un campo no puede fabricar una línea de log falsa: se vuelve
    // espacio, y del bloqueado no sobrevive nada más allá del origen.
    expect(withControl.blocked).toBe("https://x.example");
    expect(withControl.blocked).not.toContain("\n");
    // El secreto puede ir en la ruta, no sólo en la query: del documento queda el origen.
    expect(withToken.document).toBe("https://aitor.alienflow.space");
    // El tope de 512 sigue aplicándose a los campos que se registran enteros.
    expect(longDirective.directive.length).toBe(512);
  });

  it("el origen bloqueado agrupa: la ruta y la query no cuentan", () => {
    const [first, second, third] = parseReports([
      { "csp-report": { "effective-directive": "script-src", "blocked-uri": "https://cdn.example/a.js?v=1" } },
      { "csp-report": { "effective-directive": "script-src", "blocked-uri": "https://cdn.example/b.js?v=2" } },
      { "csp-report": { "effective-directive": "script-src", "blocked-uri": "https://cdn.example:8443/c.js" } },
    ]);

    expect(first.blocked).toBe("https://cdn.example");
    expect(second.blocked).toBe("https://cdn.example");
    // El puerto forma parte del origen: no es el mismo destino.
    expect(third.blocked).toBe("https://cdn.example:8443");
  });

  it("los esquemas opacos quedan en su esquema y las palabras clave tal cual", () => {
    const [data, blob, inline, evalWord] = [
      "data:image/png;base64,AAAA",
      "blob:https://aitor.alienflow.space/1f2e",
      "inline",
      "eval",
    ].map((blocked) => parseReports({ "csp-report": { "effective-directive": "img-src", "blocked-uri": blocked } })[0]);

    // Una imagen entera en base64 no cabe en una línea: basta saber que fue `data:`.
    expect(data.blocked).toBe("data:");
    expect(blob.blocked).toBe("blob:");
    // `inline` y `eval` no son URLs: ya son la respuesta.
    expect(inline.blocked).toBe("inline");
    expect(evalWord.blocked).toBe("eval");
  });
});

function mockRes() {
  const headers: Record<string, unknown> = {};
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    setHeader(name: string, value: unknown) {
      headers[name.toLowerCase()] = value;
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
  return { res, headers };
}

/** Un informe legacy de `pad` caracteres de relleno, para forzar el tope de cuerpo. */
function legacyBody(pad: number): string {
  return JSON.stringify({
    "csp-report": {
      "effective-directive": "img-src",
      "blocked-uri": "https://x.example/a.png",
      ...(pad > 0 ? { pad: "a".repeat(pad) } : {}),
    },
  });
}

/** Ejecuta el handler y devuelve el código y las líneas de log que escribió. */
async function run(body: unknown, method = "POST") {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { res } = mockRes();

  const req = {
    method,
    headers: {
      "content-type": "application/csp-report",
      "x-forwarded-for": "203.0.113.9",
      "user-agent": "csp-test",
    },
    body,
  };

  await handler(req as never, res as never);
  const lines = warn.mock.calls.map((call) => String(call[0]));
  warn.mockRestore();

  return { status: res.statusCode, lines };
}

describe("handler", () => {
  it("sólo acepta POST", async () => {
    expect((await run(undefined, "GET")).status).toBe(405);
  });

  it("registra el informe legacy como una línea", async () => {
    const { status, lines } = await run(legacyBody(0));

    expect(status).toBe(204);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("directive=img-src");
    expect(lines[0]).toContain("blocked=https://x.example");
    expect(lines[0]).toContain("count=1");
  });

  it("por debajo de 8 KiB entra y justo en el tope también", async () => {
    const { lines } = await run(legacyBody(8_000 - legacyBody(0).length));

    expect(new TextEncoder().encode(legacyBody(8_000 - legacyBody(0).length)).length).toBeLessThanOrEqual(8 * 1024);
    expect(lines).toHaveLength(1);
  });

  it("por encima de 8 KiB no registra nada, ni como texto ni como bytes", async () => {
    const big = legacyBody(9_000);

    expect((await run(big)).lines).toHaveLength(0);
    expect((await run(new TextEncoder().encode(big))).lines).toHaveLength(0);
  });

  it("un array enorme se corta en 20 informes: 20 grupos distintos", async () => {
    // Un origen por informe: si todos compartieran origen, el corte a 20 no se
    // vería en las líneas y la prueba pasaría por el motivo equivocado.
    const reports = Array.from({ length: 200 }, (_, index) => ({
      type: "csp-violation",
      body: { effectiveDirective: "img-src", blockedURL: `https://x${index}.example/a.png` },
    }));

    const { status, lines } = await run(reports);

    expect(status).toBe(204);
    expect(lines).toHaveLength(20);
    expect(lines.every((line) => line.endsWith("count=1"))).toBe(true);
  });

  it("agrupa por directiva, origen bloqueado y documento: los repetidos son una línea con su cuenta", async () => {
    const repeated = (directive: string, blocked: string, times: number) =>
      Array.from({ length: times }, () => ({
        type: "csp-violation",
        body: { effectiveDirective: directive, blockedURL: blocked },
      }));

    const { status, lines } = await run([
      ...repeated("img-src", "https://x.example/a.png", 3),
      ...repeated("connect-src", "https://y.example/api", 2),
    ]);

    expect(status).toBe(204);
    // Dos tríos distintos → dos líneas, no cinco.
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("[csp-report] directive=img-src blocked=https://x.example document=- disposition=- count=3");
    expect(lines[1]).toBe("[csp-report] directive=connect-src blocked=https://y.example document=- disposition=- count=2");

    // Dos recursos del mismo origen son el mismo aviso: una línea con la suma.
    const sameOrigin = await run([
      ...repeated("script-src", "https://cdn.example/a.js?v=1", 1),
      ...repeated("script-src", "https://cdn.example/b.js?v=2", 2),
    ]);

    expect(sameOrigin.lines).toHaveLength(1);
    expect(sameOrigin.lines[0]).toBe("[csp-report] directive=script-src blocked=https://cdn.example document=- disposition=- count=3");

    // El tope de informes se aplica antes de agrupar: 25 repeticiones cuentan 20.
    const capped = await run(repeated("img-src", "https://x.example/a.png", 25));

    expect(capped.lines).toHaveLength(1);
    expect(capped.lines[0]).toContain("count=20");
  });

  it("el mismo aviso en dos documentos distintos son dos grupos", async () => {
    const violation = (document: string) => ({
      type: "csp-violation",
      body: { effectiveDirective: "img-src", blockedURL: "https://x.example/a.png", documentURL: document },
    });

    const { status, lines } = await run([
      violation("https://aitor.alienflow.space/hub"),
      violation("https://alienflow.space/precios"),
    ]);

    expect(status).toBe(204);
    // Misma directiva y mismo origen bloqueado, pero dos documentos: dos avisos.
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      "[csp-report] directive=img-src blocked=https://x.example document=https://aitor.alienflow.space disposition=- count=1",
    );
    expect(lines[1]).toBe(
      "[csp-report] directive=img-src blocked=https://x.example document=https://alienflow.space disposition=- count=1",
    );
  });

  it("la ruta del documento no entra en la clave: dos rutas del mismo origen son un grupo", async () => {
    const violation = (document: string) => ({
      "csp-report": {
        "effective-directive": "img-src",
        "blocked-uri": "https://x.example/a.png",
        "document-uri": document,
      },
    });

    const { lines } = await run([
      violation("https://aitor.alienflow.space/hub"),
      violation("https://aitor.alienflow.space/hub/partida/7?token=secreto#frag"),
    ]);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(
      "[csp-report] directive=img-src blocked=https://x.example document=https://aitor.alienflow.space disposition=- count=2",
    );
    // La ruta y el token tampoco llegan al log, ni siquiera como parte de la clave.
    expect(lines[0]).not.toContain("/hub");
    expect(lines[0]).not.toContain("token=");
  });

  it("repetir el mismo trío no multiplica líneas: una con la cuenta", async () => {
    const { lines } = await run(
      Array.from({ length: 4 }, () => ({
        type: "csp-violation",
        body: {
          effectiveDirective: "connect-src",
          blockedURL: "https://pnyigikagdxqaogbiift.supabase.co/rest/v1",
          documentURL: "https://aitor.alienflow.space/hub",
        },
      })),
    );

    expect(lines).toEqual([
      "[csp-report] directive=connect-src blocked=https://pnyigikagdxqaogbiift.supabase.co document=https://aitor.alienflow.space disposition=- count=4",
    ]);
  });

  it("JSON roto responde 204 y no registra ni lanza", async () => {
    const { status, lines } = await run("{ no soy json");

    expect(status).toBe(204);
    expect(lines).toHaveLength(0);
  });

  it("no registra la ruta ni la query del documento: un token en la URL no llega al log", async () => {
    const { status, lines } = await run({
      "csp-report": {
        "effective-directive": "img-src",
        "blocked-uri": "https://x.example/a.png",
        "document-uri": "https://aitor.alienflow.space/auth/callback/abc123?token=secreto-de-prueba#frag",
      },
    });

    expect(status).toBe(204);
    expect(lines).toHaveLength(1);
    // La línea entera, para que el formato no se mueva sin que salte esta prueba.
    expect(lines[0]).toBe(
      "[csp-report] directive=img-src blocked=https://x.example document=https://aitor.alienflow.space disposition=- count=1",
    );
    expect(lines[0]).not.toContain("token=");
    expect(lines[0]).not.toContain("/auth/callback");
  });

  it("un salto de línea en un campo no fabrica una línea de log", async () => {
    const { status, lines } = await run({
      "csp-report": {
        "effective-directive": "img-src\n[csp-report] directive=fake",
        "blocked-uri": "https://x.example/a.png\n[csp-report] directive=fake2",
      },
    });

    expect(status).toBe(204);
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain("\n");
    // El salto se vuelve espacio y el aviso sigue siendo una línea; del bloqueado
    // sólo queda el origen, así que su texto inyectado desaparece del todo.
    expect(lines[0]).toBe(
      "[csp-report] directive=img-src [csp-report] directive=fake blocked=https://x.example document=- disposition=- count=1",
    );
  });
});
