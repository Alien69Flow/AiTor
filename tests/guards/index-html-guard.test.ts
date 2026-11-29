/**
 * Guardián de código ejecutable en `index.html`.
 *
 * `'unsafe-inline'` en `script-src` sólo hace falta si hay código dentro de un
 * `<script>` en el propio documento, o en un atributo de evento. Hoy no hay
 * ninguno y no debe haberlo: el día que alguien pegue uno a mano, la política
 * tendría que abrirse, y abrirla desactiva la protección contra XSS en toda la
 * app, no sólo en esa línea.
 *
 * El criterio es el del navegador, no una lista de excepciones: ejecuta el
 * `<script>` sin `src` cuyo `type` está vacío o es un MIME de JavaScript (o
 * `module`), y ejecuta el que tiene `src` cuando ese `src` es un `javascript:`
 * o un `data:` con MIME de JavaScript. Todo lo demás es un bloque de datos que
 * el navegador no ejecuta: `application/ld+json` (Schema.org),
 * `application/json`, `importmap`, `speculationrules` y los tipos desconocidos.
 *
 * Se parsea con `DOMParser` y no con una expresión regular: el `type` y el
 * `src` pueden venir en cualquier orden y con comillas simples o dobles, y un
 * `<script>` dentro de un comentario no es un script.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// jsdom sirve los módulos desde `http://localhost/`, así que `import.meta.url`
// no es un `file:`; la raíz del proyecto, que es el cwd de Vitest, sí vale.
const INDEX = readFileSync(path.resolve(process.cwd(), "index.html"), "utf8");

/** Los MIME de JavaScript que el navegador ejecuta, ya sin parámetros. */
const MIME_JS = /^(?:text|application)\/(?:x-)?(?:java|ecma)script$|^(?:text|application)\/jscript$/;

/** ¿Este MIME hace que el navegador ejecute el contenido? */
function esMimeJs(valor: string): boolean {
  // `text/javascript; charset=utf-8` ejecuta igual: manda la esencia del MIME.
  const esencia = valor.split(";")[0].trim().toLowerCase();
  // `module` no es un MIME, pero también ejecuta.
  return esencia === "module" || MIME_JS.test(esencia);
}

/** ¿Un `type` así hace que el `<script>` ejecute? */
function ejecuta(type: string | null): boolean {
  // Sin `type` el navegador ejecuta el contenido como JavaScript clásico.
  if (type === null || type.trim() === "") return true;
  return esMimeJs(type);
}

/**
 * ¿Este `src` ejecuta código? Un `src` no es código en línea en sentido
 * estricto, pero `javascript:` y `data:text/javascript,…` sí ejecutan, y la CSP
 * sin `'unsafe-inline'` no los frena: son esquemas de URL, no contenido.
 */
function srcEjecuta(src: string | null): boolean {
  if (src === null) return false;
  // El navegador ignora espacios y controles dentro de la URL, y el esquema no
  // distingue mayúsculas: `JaVaScRiPt:` ejecuta igual.
  const url = src.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
  if (url.startsWith("javascript:")) return true;
  if (!url.startsWith("data:")) return false;
  const resto = url.slice("data:".length);
  const coma = resto.indexOf(",");
  // La media type va antes de la coma: `data:text/javascript;base64,…`.
  return esMimeJs(coma === -1 ? resto : resto.slice(0, coma));
}

/** Los `<script>` de `html` que el navegador ejecutaría, recortados al mensaje. */
function scriptsEjecutables(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return Array.from(doc.querySelectorAll("script"))
    .filter((script) => {
      const src = script.getAttribute("src");
      return src === null ? ejecuta(script.getAttribute("type")) : srcEjecuta(src);
    })
    .map((script) => script.outerHTML.replace(/\s+/g, " ").slice(0, 140));
}

/** Los atributos de evento (`onclick`, `onerror`…) de `html`, recortados. */
function manejadoresInline(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const encontrados: string[] = [];
  for (const el of Array.from(doc.querySelectorAll("*"))) {
    for (const attr of Array.from(el.attributes)) {
      if (!/^on/i.test(attr.name)) continue;
      // También el `on*` vacío: el navegador no lo ejecuta, pero es un marcador
      // a punto de rellenarse y aquí no tiene nada que hacer.
      encontrados.push(`<${el.tagName.toLowerCase()} ${attr.name}="…">`);
    }
  }
  return encontrados;
}

describe("index.html no lleva código ejecutable dentro de un <script>", () => {
  it("el detector muerde, y hay algo que morder", () => {
    // Sin fichero no hay nada que guardar y todas las comprobaciones pasarían
    // por vacío.
    expect(INDEX.length).toBeGreaterThan(0);

    // Lo que ejecuta: sin `type`, como `module`, o con un MIME de JavaScript.
    expect(scriptsEjecutables(`<script>alert(1)</script>`)).toHaveLength(1);
    expect(scriptsEjecutables(`<script type="module">init()</script>`)).toHaveLength(1);
    expect(scriptsEjecutables(`<script type="text/javascript; charset=utf-8">x()</script>`)).toHaveLength(1);
    expect(scriptsEjecutables(`<script type="application/javascript">x()</script>`)).toHaveLength(1);
    expect(scriptsEjecutables(`<script type=''>x()</script>`)).toHaveLength(1);

    // Con `src`, pero el `src` es código: `javascript:` y `data:` con MIME de
    // JavaScript ejecutan y la CSP no los frena con `'unsafe-inline'`.
    expect(scriptsEjecutables(`<script src="javascript:alert(1)"></script>`)).toHaveLength(1);
    expect(scriptsEjecutables(`<script src=" JaVaScRiPt:alert(1)"></script>`)).toHaveLength(1);
    expect(scriptsEjecutables(`<script src="data:text/javascript,alert(1)"></script>`)).toHaveLength(1);
    expect(
      scriptsEjecutables(`<script src="data:application/javascript;base64,ZXZhbCgxKQ=="></script>`)
    ).toHaveLength(1);

    // Lo que no ejecuta: bloques de datos. `ld+json` es el que ya está en el
    // `index.html` real, y por eso el guardián tiene que dejarlo pasar.
    expect(scriptsEjecutables(`<script type="application/ld+json">{"@type":"Organization"}</script>`)).toHaveLength(0);
    expect(scriptsEjecutables(`<script type="application/json">{}</script>`)).toHaveLength(0);
    expect(scriptsEjecutables(`<script type="importmap">{"imports":{}}</script>`)).toHaveLength(0);
    expect(scriptsEjecutables(`<script type="text/x-template"><b>hola</b></script>`)).toHaveLength(0);

    // Un `src` normal no es código en línea, un `data:` que no es JavaScript
    // tampoco, y dentro de un comentario no hay script.
    expect(scriptsEjecutables(`<script src="/src/main.tsx"></script>`)).toHaveLength(0);
    expect(scriptsEjecutables(`<script src="//cdn.example/app.js"></script>`)).toHaveLength(0);
    expect(scriptsEjecutables(`<script src="data:application/ld+json,{}"></script>`)).toHaveLength(0);
    expect(scriptsEjecutables(`<script src="data:text/plain,hola"></script>`)).toHaveLength(0);
    expect(scriptsEjecutables(`<!-- <script>x()</script> -->`)).toHaveLength(0);
  });

  it("el index.html real no tiene ninguno", () => {
    // Si esto se pone rojo, el arreglo no es abrir la CSP: es mover ese código
    // a un módulo con `src`, o a un fichero de `/public`.
    expect(scriptsEjecutables(INDEX)).toEqual([]);
  });

  it("el bloque de datos estructurados sigue ahí, y es el que se ignora", () => {
    const doc = new DOMParser().parseFromString(INDEX, "text/html");
    const datos = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));

    // Que exista y parsee demuestra que la excepción cubre un bloque real y no
    // un hueco: si desapareciera, el `ld+json` no sería lo que se está
    // dejando pasar y habría que revisar el criterio.
    expect(datos).toHaveLength(1);
    expect(JSON.parse(datos[0].textContent ?? "")).toMatchObject({ "@type": "Organization" });
  });
});

describe("index.html no lleva atributos de evento", () => {
  it("el detector muerde, y hay algo que morder", () => {
    // Un `on*` ejecuta sin que `script-src` lo pare: no es un script, es un
    // atributo del propio HTML.
    expect(manejadoresInline(`<div onclick="alert(1)"></div>`)).toHaveLength(1);
    expect(manejadoresInline(`<img src="x" onerror="alert(1)">`)).toHaveLength(1);
    expect(manejadoresInline(`<body onload='init()'>`)).toHaveLength(1);
    expect(manejadoresInline(`<a href="#" onmouseover="">x</a>`)).toHaveLength(1);
    expect(manejadoresInline(`<div onclick="a()" onkeyup="b()"></div>`)).toHaveLength(2);

    // Lo que no es un manejador: un atributo normal, un `data-on…` (que es
    // dato, no evento) y lo que está dentro de un comentario.
    expect(manejadoresInline(`<div class="x" id="y"></div>`)).toHaveLength(0);
    expect(manejadoresInline(`<div data-onclick="x"></div>`)).toHaveLength(0);
    expect(manejadoresInline(`<!-- <div onclick="x()"></div> -->`)).toHaveLength(0);
  });

  it("el index.html real no tiene ninguno", () => {
    // Si esto se pone rojo, el arreglo es un `addEventListener` en el módulo
    // que ya se carga, no abrir la CSP.
    expect(manejadoresInline(INDEX)).toEqual([]);
  });
});
