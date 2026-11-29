import { describe, expect, it } from "vitest";
import {
  agregar,
  informesDeLineas,
  lineasDeLog,
  origen,
  parseInforme,
  recorteDe,
  resumenDeLog,
  ventanaDe,
} from "./csp-agregador.mjs";

/**
 * El agregador traduce líneas de log a filas de `csp_reports_daily`. Si lee mal
 * una línea, la tabla miente sobre qué orígenes usa el sitio, y la decisión de
 * qué quitar de la política se toma con esos números. Aquí se fija la lectura,
 * el recorte a origen, la suma, la ventana que hace segura una segunda pasada, la
 * ventana fija del cron y el recorte de la consulta a Vercel, sin red y sin base
 * de datos.
 */

const INFORME =
  "[csp-report] directive=img-src blocked=https://x.example/a.png document=- disposition=report count=1";
const CUANDO = "2026-11-27T10:00:00.000Z";

const sinFechaDe = (mensaje) => ({ mensaje, cuando: null });
const lineaEn = (iso) =>
  JSON.stringify({ type: "log", data: { message: INFORME, timestamp: Date.parse(iso) } });
const volcado = (...isos) => isos.map(lineaEn).join("\n");
const resumen = (extra = {}) =>
  JSON.stringify({ type: "summary", recordsReturned: 100, timeRange: {}, ...extra });

describe("parseInforme", () => {
  it("lee la línea del contrato del colector", () => {
    expect(
      parseInforme(
        "[csp-report] directive=connect-src blocked=https://api.coingecko.com/api document=https://aitor.alienflow.space disposition=report count=3",
      ),
    ).toEqual({
      directiva: "connect-src",
      blocked: "https://api.coingecko.com/api",
      document: "https://aitor.alienflow.space",
      disposition: "report",
      count: 3,
    });
  });

  it("acepta los campos vacíos que escribe el colector como guion", () => {
    const informe = parseInforme(
      "[csp-report] directive=img-src blocked=- document=- disposition=- count=1",
    );
    expect(informe).toMatchObject({ blocked: "-", document: "-", disposition: "-" });
  });

  it("no inventa un informe donde no lo hay", () => {
    expect(parseInforme("hola")).toBeNull();
    expect(parseInforme("[csp-report] directive=img-src count=1")).toBeNull();
    expect(parseInforme(null)).toBeNull();
  });

  it("lee la línea aunque venga con texto delante", () => {
    const informe = parseInforme(`2026-11-27T10:00:00Z  ${INFORME}`);
    expect(informe?.directiva).toBe("img-src");
  });
});

describe("origen", () => {
  it("recorta una URL a su origen, que es lo que se agrega", () => {
    expect(origen("https://cdn.example/x.js?a=1#f")).toBe("https://cdn.example");
    expect(origen("https://cdn.example:8443/x.js")).toBe("https://cdn.example:8443");
  });

  it("deja tal cual lo que no es una URL: es justo lo que hay que arreglar", () => {
    expect(origen("inline")).toBe("inline");
    expect(origen("data:application/javascript;base64,AAAA")).toBe(
      "data:application/javascript;base64,AAAA",
    );
    expect(origen("- ")).toBe("-");
    expect(origen("")).toBe("-");
  });

  it("corta al tope de la columna en vez de romper el insert", () => {
    expect(origen("data:" + "b".repeat(1000)).length).toBe(512);
  });
});

describe("agregar", () => {
  const dia = (hora) => new Date(`2026-11-27T${hora}:00:00.000Z`);

  it("suma el count de la misma clave y guarda la ventana", () => {
    const filas = agregar([
      {
        directiva: "img-src",
        blocked: "https://x.example/a.png",
        document: "https://aitor.alienflow.space",
        count: 3,
        cuando: dia("08"),
      },
      {
        directiva: "img-src",
        blocked: "https://x.example/b.png",
        document: "https://aitor.alienflow.space",
        count: 2,
        cuando: dia("17"),
      },
    ]);

    expect(filas).toEqual([
      {
        dia: "2026-11-27",
        directiva: "img-src",
        blocked_origen: "https://x.example",
        document_origen: "https://aitor.alienflow.space",
        count: 5,
        first_seen: "2026-11-27T08:00:00.000Z",
        last_seen: "2026-11-27T17:00:00.000Z",
      },
    ]);
  });

  it("separa por día: una fila no puede empezar un día y acabar en otro", () => {
    const filas = agregar([
      { directiva: "img-src", blocked: "https://x.example/a.png", document: "-", count: 1, cuando: dia("23") },
      {
        directiva: "img-src",
        blocked: "https://x.example/a.png",
        document: "-",
        count: 1,
        cuando: new Date("2026-11-28T00:10:00.000Z"),
      },
    ]);

    expect(filas.map((fila) => fila.dia)).toEqual(["2026-11-27", "2026-11-28"]);
  });

  it("separa por directiva y por origen del documento", () => {
    const filas = agregar([
      {
        directiva: "img-src",
        blocked: "https://x.example/a.png",
        document: "https://aitor.alienflow.space",
        count: 1,
        cuando: dia("09"),
      },
      {
        directiva: "font-src",
        blocked: "https://x.example/a.png",
        document: "https://aitor.alienflow.space",
        count: 1,
        cuando: dia("09"),
      },
      {
        directiva: "img-src",
        blocked: "https://x.example/a.png",
        document: "https://alienflow.space/hub",
        count: 1,
        cuando: dia("09"),
      },
    ]);

    expect(filas).toHaveLength(3);
    expect(filas.map((fila) => `${fila.directiva} ${fila.document_origen}`)).toEqual([
      "img-src https://aitor.alienflow.space",
      "font-src https://aitor.alienflow.space",
      "img-src https://alienflow.space",
    ]);
  });

  it("descarta lo que no tiene fecha válida en vez de inventarse un día", () => {
    expect(
      agregar([
        { directiva: "img-src", blocked: "- ", document: "-", count: 1, cuando: new Date("no") },
        { directiva: "img-src", blocked: "-", document: "-", count: 1, cuando: null },
      ]),
    ).toEqual([]);
  });
});

describe("líneas de log a informes", () => {
  it("lee el JSON de v64 (`data`) y el evento suelto de antes", () => {
    const salida = [
      lineaEn(CUANDO),
      JSON.stringify({ message: INFORME, timestamp: Date.parse(CUANDO) }),
      JSON.stringify({ type: "log", data: { message: "otra cosa del log", timestamp: 0 } }),
    ].join("\n");

    const { entradas, sinFecha, ventana } = informesDeLineas(lineasDeLog(salida));

    expect(sinFecha).toBe(0);
    expect(entradas).toHaveLength(2);
    expect(entradas[0]).toMatchObject({ directiva: "img-src", count: 1 });
    expect(entradas[0].cuando.toISOString()).toBe(CUANDO);
    expect(ventana.hasta.toISOString()).toBe(CUANDO);
  });

  it("una línea sin fecha no se pierde: se cuenta hoy y se dice cuántas", () => {
    const ahora = new Date("2026-11-27T12:00:00.000Z");
    const { entradas, sinFecha, ventana } = informesDeLineas([sinFechaDe(INFORME)], ahora);

    expect(sinFecha).toBe(1);
    expect(entradas[0].cuando).toBe(ahora);
    expect(ventana).toBeNull();
  });

  it("el texto plano del CLI no rompe nada", () => {
    const lineas = lineasDeLog("aviso: nada que leer\n\n");
    expect(lineas).toHaveLength(1);
    expect(lineas[0].cuando).toBeNull();
    expect(informesDeLineas(lineas).entradas).toEqual([]);
  });
});

describe("ventana recortada", () => {
  it("lee el resumen de la consulta aunque venga detrás de cientos de líneas", () => {
    const salida = [lineaEn(CUANDO), lineaEn(CUANDO), resumen({ pagination: { hasMore: false } })].join(
      "\n",
    );

    expect(resumenDeLog(salida)?.type).toBe("summary");
    expect(recorteDe(resumenDeLog(salida))).toBeNull();
  });

  it("avisa cuando la consulta trae menos registros de los que hay", () => {
    expect(
      recorteDe({ type: "summary", recordsReturned: 10000, pagination: { hasMore: true } }),
    ).toMatch(/10000 registros y hay más/);
  });

  it("avisa cuando el plan no conserva tramos de la ventana", () => {
    expect(
      recorteDe({ type: "summary", excludedIntervals: [{ from: "…", to: "…" }] }),
    ).toMatch(/excluye 1 tramo/);
  });

  it("sin resumen no inventa un recorte: eso lo decide quien llama", () => {
    expect(resumenDeLog(lineaEn(CUANDO))).toBeNull();
    expect(recorteDe(null)).toBeNull();
  });
});

describe("ventana fija del cron", () => {
  it("sin los dos extremos no hay ventana, y con uno solo se queja", () => {
    expect(ventanaDe(null, null)).toBeNull();
    expect(ventanaDe(undefined, undefined)).toBeNull();
    expect(() => ventanaDe("2026-11-27T09:00:00Z", null)).toThrow(/van juntos/);
    expect(() => ventanaDe(null, "2026-11-27T10:00:00Z")).toThrow(/van juntos/);
  });

  it("rechaza lo que no es una fecha y un rango al revés", () => {
    expect(() => ventanaDe("ayer", "2026-11-27T10:00:00Z")).toThrow(/ISO 8601/);
    expect(() => ventanaDe("2026-11-27T10:00:00Z", "9h")).toThrow(/ISO 8601/);
    expect(() => ventanaDe("2026-11-27T10:00:00Z", "2026-11-27T09:00:00Z")).toThrow(/anterior/);
    expect(() => ventanaDe("2026-11-27T10:00:00Z", "2026-11-27T10:00:00Z")).toThrow(/anterior/);
  });

  it("dos horas seguidas no comparten ni un instante", () => {
    const hora = ventanaDe("2026-11-27T09:00:00.000Z", "2026-11-27T09:59:59.999Z");
    const siguiente = ventanaDe("2026-11-27T10:00:00.000Z", "2026-11-27T10:59:59.999Z");

    // Es lo que el `exclude` de `csp_reports_windows` exige: si se tocaran, la
    // segunda pasada abortaría con 23P01.
    expect(hora.hasta.getTime()).toBeLessThan(siguiente.desde.getTime());
    expect(hora.hasta.toISOString()).toBe("2026-11-27T09:59:59.999Z");
  });

  it("con ventana fija, una línea sin fecha se cuenta al cierre y no cambia de día", () => {
    const fija = ventanaDe("2026-11-27T09:00:00.000Z", "2026-11-27T09:59:59.999Z");
    const { entradas, sinFecha } = informesDeLineas([sinFechaDe(INFORME)], fija.hasta);

    expect(sinFecha).toBe(1);
    expect(entradas[0].cuando).toEqual(fija.hasta);
    expect(agregar(entradas)[0]).toMatchObject({
      dia: "2026-11-27",
      first_seen: "2026-11-27T09:59:59.999Z",
      last_seen: "2026-11-27T09:59:59.999Z",
    });
  });
});

describe("reejecutar la misma ventana", () => {
  it("dos pasadas del mismo volcado dan la misma ventana y las mismas filas", () => {
    const iso = ["2026-11-27T08:00:00.000Z", "2026-11-27T09:00:00.000Z"];

    const primera = informesDeLineas(lineasDeLog(volcado(...iso)));
    const segunda = informesDeLineas(lineasDeLog(volcado(...iso)));

    // Es la misma ventana: el RPC la reconoce y no vuelve a sumar nada.
    expect(segunda.ventana).toEqual(primera.ventana);
    expect(primera.ventana).toEqual({ desde: new Date(iso[0]), hasta: new Date(iso[1]) });
    expect(agregar(segunda.entradas)).toEqual(agregar(primera.entradas));
  });

  it("una ventana desplazada no es igual aunque comparta el borde", () => {
    const primera = informesDeLineas(
      lineasDeLog(volcado("2026-11-27T08:00:00.000Z", "2026-11-27T09:00:00.000Z")),
    );
    const desplazada = informesDeLineas(
      lineasDeLog(volcado("2026-11-27T09:00:00.000Z", "2026-11-27T10:00:00.000Z")),
    );

    // Se tocan en el borde: es una ventana distinta que pisa la anterior, y es
    // el RPC quien la rechaza. Aquí se fija que no se confunden.
    expect(desplazada.ventana.desde.getTime()).toBe(primera.ventana.hasta.getTime());
    expect(desplazada.ventana).not.toEqual(primera.ventana);
  });

  it("sin ninguna fecha no hay ventana que identificar", () => {
    const { entradas, ventana } = informesDeLineas([sinFechaDe(INFORME), sinFechaDe(INFORME)]);

    expect(entradas).toHaveLength(2);
    expect(ventana).toBeNull();
  });
});
