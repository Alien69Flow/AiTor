#!/usr/bin/env node
/**
 * Agregador de los informes CSP del colector (#168, seguimiento 1).
 *
 * El colector escribe una línea por informe en los Runtime Logs, y ese log rota
 * con el plan. Esta herramienta lee esas líneas y las reduce a
 * `public.csp_reports_daily`: cuántas veces aparece cada par (directiva, origen
 * bloqueado, origen del documento) en cada día. Lo que se quiere responder con
 * ella es qué origen de la política no aparece nunca y puede salir antes de
 * pasar de `Report-Only` a bloqueo.
 *
 * El contrato de la línea lo fija `api/csp-report.ts`:
 *
 *   [csp-report] directive=connect-src blocked=https://api.coingecko.com/api document=https://aitor.alienflow.space disposition=report count=3
 *
 * `count` son los informes iguales que venían en la misma petición y `-` es un
 * campo vacío. El documento ya llega recortado a origen; el bloqueado no, así
 * que aquí se recorta también, que es lo que permite agregar por origen.
 *
 * Uso:
 *   node scripts/csp-agregador.mjs --entrada volcado.jsonl   # o - para stdin
 *   node scripts/csp-agregador.mjs --ventana 24h             # pide los logs a Vercel
 *   node scripts/csp-agregador.mjs --desde 2026-11-27T09:00:00Z --hasta 2026-11-27T09:59:59.999Z
 *   ... y --dry-run para imprimir el agregado sin escribir en Supabase
 *
 * Variables:
 *   SUPABASE_URL (o VITE_SUPABASE_URL) y SUPABASE_SERVICE_ROLE_KEY, para escribir
 *   VERCEL_TOKEN, VERCEL_PROJECT y VERCEL_SCOPE, para --ventana y --desde
 *
 * Códigos de salida: 0 hecho · 1 fallo · 2 sin verificar (falta el origen de los
 * datos o con qué escribir; también es rojo, porque un agregador que no puede
 * agregar no está bien).
 *
 * Agregar dos veces el mismo periodo era la forma de inflar los números sin que
 * nadie se enterara. Ahora la ventana —del primer al último instante que traen
 * las líneas, o la que se pide con --desde/--hasta— viaja con las filas y el RPC
 * la guarda: repetirla no escribe nada y una que se solape con otra ya agregada
 * se rechaza. Y si la consulta a Vercel viene recortada —devuelve 100 registros
 * por defecto—, tampoco escribe: el total de un trozo es peor que ningún total.
 *
 * Para el cron los dos extremos se pasan a mano: una ventana relativa acaba en
 * el instante de arranque, así que dos pasadas seguidas se tocan y el RPC las
 * rechazaría por solapadas. Con la hora cerrada, cada fila de
 * `csp_reports_windows` es una hora exacta.
 */

import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const ejecutar = promisify(execFile);

const URL_SUPABASE = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "")
  .trim()
  .replace(/\/+$/, "");
const CLAVE_SUPABASE = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
const TOKEN_VERCEL = (process.env.VERCEL_TOKEN || "").trim();
const PROYECTO = (process.env.VERCEL_PROJECT || "ai-tor").trim();
const EQUIPO = (process.env.VERCEL_SCOPE || "alien-flow-space").trim();

/** Versión fija del CLI: `npx` se lo trae al vuelo, sin árbol de dependencias. */
const CLI = "vercel@64";

/**
 * Registros por consulta. Sin esto el CLI devuelve 100, que para una ventana de
 * 24 h es el primer tramo del día y no el día; se pide el máximo y, aun así, se
 * comprueba que no haya quedado nada fuera.
 */
const LIMITE_VENTANA = "10000";

/** Tope de campo que aplica el colector (`MAX_FIELD_CHARS`): más largo no es un origen. */
const MAX_CARACTERES = 512;

/**
 * La línea, anclada a la forma que escribe el colector: cinco campos en orden
 * fijo y el recuento al final. `blocked` y `document` admiten espacios (el
 * colector sólo quita controles), así que el patrón no puede exigir `\S`.
 *
 * Sin `^` ni `$`: el mensaje puede venir dentro de un JSON del CLI, con comillas
 * y un `timestamp` detrás del `count`, y anclar el final dejaba la línea sin
 * leer — que es peor que tolerar texto alrededor, porque el recuento salía cero
 * y el script decía que no había nada que escribir.
 */
const PATRON_INFORME =
  /\[csp-report\]\s+directive=(.*?)\s+blocked=(.*?)\s+document=(.*?)\s+disposition=(.*?)\s+count=(\d+)/;

/** Una línea del log a informe, o null si no es un informe. */
export function parseInforme(linea) {
  const encontrado = PATRON_INFORME.exec(String(linea ?? "").trim());
  if (!encontrado) return null;

  const [, directiva, blocked, document, disposition, count] = encontrado;
  return {
    directiva: directiva.slice(0, MAX_CARACTERES),
    blocked,
    document,
    disposition: disposition.slice(0, MAX_CARACTERES),
    count: Math.max(1, Number.parseInt(count, 10) || 1),
  };
}

/**
 * El origen de un valor del log. Un `http(s)`/`ws(s)` se queda en su origen; lo
 * que no es una URL (`inline`, `eval`, `data:`, `-`) se guarda tal cual, porque
 * perderlo sería perder justo la parte que hay que arreglar.
 */
export function origen(valor) {
  const texto = String(valor ?? "").trim();
  if (!texto) return "-";

  try {
    const url = new URL(texto);
    if (["http:", "https:", "ws:", "wss:"].includes(url.protocol)) return url.origin;
    return texto.slice(0, MAX_CARACTERES);
  } catch {
    // No es una URL: se guarda el valor entero, con el tope de la columna.
    return texto.slice(0, MAX_CARACTERES);
  }
}

/**
 * Las filas agregadas: una por (día, directiva, origen bloqueado, origen del
 * documento), con el recuento sumado y la ventana ensanchada.
 *
 * Un informe sin fecha válida se descarta: sin fecha no hay día, y un día
 * inventado es peor que un informe perdido — el que llama puede contarlos.
 */
export function agregar(entradas) {
  const filas = new Map();

  for (const entrada of entradas) {
    if (!entrada || typeof entrada.directiva !== "string" || !entrada.directiva) continue;
    const cuando =
      entrada.cuando instanceof Date && !Number.isNaN(entrada.cuando.getTime())
        ? entrada.cuando
        : null;
    if (!cuando) continue;

    const dia = cuando.toISOString().slice(0, 10);
    const blocked = origen(entrada.blocked);
    const document = origen(entrada.document);
    const clave = [dia, entrada.directiva, blocked, document].join("\u0000");
    const fila = filas.get(clave);

    if (fila) {
      fila.count += entrada.count;
      if (cuando < fila.first_seen) fila.first_seen = cuando;
      if (cuando > fila.last_seen) fila.last_seen = cuando;
      continue;
    }

    filas.set(clave, {
      dia,
      directiva: entrada.directiva,
      blocked_origen: blocked,
      document_origen: document,
      count: entrada.count,
      first_seen: cuando,
      last_seen: cuando,
    });
  }

  return [...filas.values()].map((fila) => ({
    ...fila,
    first_seen: fila.first_seen.toISOString(),
    last_seen: fila.last_seen.toISOString(),
  }));
}

/**
 * `vercel logs --json` imprime JSON por línea. En v64 cada registro es
 * `{"type":"log","data":{…}}` y el evento va dentro de `data`; antes el evento
 * venía suelto. Se miran las dos formas, y si no hay `message` ni `text` se usa
 * el evento entero serializado, que sigue llevando el texto a buscar.
 */
export function lineasDeLog(salida) {
  const lineas = [];

  for (const cruda of String(salida).split("\n")) {
    const texto = cruda.trim();
    if (!texto) continue;

    try {
      const registro = JSON.parse(texto);
      const evento = registro?.data && typeof registro.data === "object" ? registro.data : registro;
      const mensaje =
        typeof evento?.message === "string"
          ? evento.message
          : typeof evento?.text === "string"
            ? evento.text
            : JSON.stringify(evento);
      lineas.push({ mensaje, cuando: fechaDe(evento) });
    } catch {
      lineas.push({ mensaje: texto, cuando: null });
    }
  }

  return lineas;
}

function fechaDe(evento) {
  for (const valor of [evento?.timestamp, evento?.date, evento?.createdAt]) {
    if (typeof valor === "number" && Number.isFinite(valor)) return new Date(valor);
    if (typeof valor === "string") {
      const fecha = new Date(valor);
      if (!Number.isNaN(fecha.getTime())) return fecha;
    }
  }
  return null;
}

/**
 * El resumen que el CLI escribe al final de la salida: `recordsReturned`,
 * `timeRange`, `pagination` y `excludedIntervals`. Es lo único que dice si lo
 * que llegó es la ventana entera o su primer tramo, así que sin él no se
 * escribe: una ventana de 24 h devuelve 100 registros por defecto y el total
 * saldría corto sin avisar.
 */
export function resumenDeLog(salida) {
  let resumen = null;

  for (const cruda of String(salida).split("\n")) {
    const texto = cruda.trim();
    if (!texto) continue;

    try {
      const registro = JSON.parse(texto);
      if (registro?.type === "summary") resumen = registro;
    } catch {
      // Una línea que no es JSON es un registro en texto plano, no un resumen.
    }
  }

  return resumen;
}

/**
 * Qué decir de un resumen, o null si la consulta trae todo lo pedido.
 *
 * `pagination.hasMore` es el recorte por tope de registros; `excludedIntervals`
 * son los tramos que el plan no conserva. En los dos casos lo agregado sería el
 * total de un trozo y no el del periodo, que es justo lo que no puede pasar.
 */
export function recorteDe(resumen) {
  if (!resumen) return null;

  if (resumen.pagination?.hasMore === true) {
    return `la consulta se quedó en ${resumen.recordsReturned ?? "?"} registros y hay más`;
  }

  const excluidos = Array.isArray(resumen.excludedIntervals) ? resumen.excludedIntervals : [];
  if (excluidos.length > 0) {
    return `la consulta excluye ${excluidos.length} tramo(s) que el plan no conserva`;
  }

  return null;
}

/**
 * De líneas de log a entradas para `agregar`, más la ventana que cubren.
 *
 * Una línea sin fecha se cuenta al momento de la pasada y se devuelve cuántas
 * eran: si el CLI cambiara y dejara de mandar `timestamp`, el agregado seguiría
 * saliendo, y quien lea el recuento del log sabe que ese día es aproximado.
 *
 * La ventana sale sólo de las líneas que traen fecha de verdad. Una que se
 * inventara `ahora` ensancharía el rango hasta el presente y haría que dos
 * pasadas cualesquiera se solaparan: es la ventana la que dice si esto ya se
 * contó, así que no puede llevar datos de relleno.
 */
export function informesDeLineas(lineas, ahora = new Date()) {
  const entradas = [];
  let sinFecha = 0;
  let desde = null;
  let hasta = null;

  for (const linea of lineas) {
    const informe = parseInforme(linea?.mensaje);
    if (!informe) continue;

    const delLog =
      linea.cuando instanceof Date && !Number.isNaN(linea.cuando.getTime())
        ? linea.cuando
        : null;

    if (delLog) {
      if (!desde || delLog < desde) desde = delLog;
      if (!hasta || delLog > hasta) hasta = delLog;
    } else {
      sinFecha += 1;
    }

    entradas.push({ ...informe, cuando: delLog ?? ahora });
  }

  return { entradas, sinFecha, ventana: desde && hasta ? { desde, hasta } : null };
}

const USO =
  "uso: node scripts/csp-agregador.mjs --entrada <fichero|-> | --ventana <1h|24h> | --desde <ISO> --hasta <ISO> [--dry-run]";

/**
 * El término de `--query` va entre comillas: `vercel logs` filtra con un
 * subconjunto de KQL, donde el guion puede leerse como negación y `csp-report`
 * se convertiría en `csp` menos `report`. Entrecomillado es una frase, y es la
 * forma documentada de pasar un valor con caracteres reservados.
 */
const comoTermino = (texto) => `"${String(texto).replace(/"/g, "")}"`;

/**
 * La ventana que se pide a mano: `--desde` y `--hasta`, los dos o ninguno.
 *
 * Existe para el cron: una ventana relativa (`--ventana 1h`) acaba en el
 * instante de arranque, así que dos pasadas seguidas se tocan y el RPC, que
 * rechaza ventanas solapadas, devolvería `23P01`. Con los dos extremos puestos,
 * la ventana que se guarda es la que se pidió —no la que salga de las fechas de
 * las líneas— y dos horas consecutivas no comparten ni un instante.
 */
export function ventanaDe(desde, hasta) {
  if (!desde && !hasta) return null;
  if (!desde || !hasta) throw new Error("--desde y --hasta van juntos");

  const de = new Date(desde);
  const a = new Date(hasta);
  if (Number.isNaN(de.getTime()) || Number.isNaN(a.getTime())) {
    throw new Error("--desde y --hasta tienen que ser fechas ISO 8601");
  }
  if (de >= a) throw new Error("--desde tiene que ser anterior a --hasta");

  return { desde: de, hasta: a };
}

async function leerEntrada(ruta) {
  if (ruta !== "-") return readFile(ruta, "utf8");

  const trozos = [];
  for await (const trozo of process.stdin) trozos.push(trozo);
  return Buffer.concat(trozos).toString("utf8");
}

async function leerVentana(ventana, fija) {
  if (!TOKEN_VERCEL) {
    return { status: "skip", detail: "falta VERCEL_TOKEN: no se pueden leer los Runtime Logs" };
  }

  // Con ventana fija se piden los dos extremos: sin `--until` la consulta
  // acabaría «ahora» y volvería a solaparse con la hora siguiente.
  const rango = fija
    ? ["--since", fija.desde.toISOString(), "--until", fija.hasta.toISOString()]
    : ["--since", ventana];

  try {
    const { stdout } = await ejecutar(
      "npx",
      [
        "--yes",
        CLI,
        "logs",
        "--json",
        ...rango,
        "--limit",
        LIMITE_VENTANA,
        "--query",
        comoTermino("csp-report"),
        "--project",
        PROYECTO,
        "--scope",
        EQUIPO,
      ],
      { timeout: 180_000, maxBuffer: 16 * 1024 * 1024 },
    );

    const resumen = resumenDeLog(stdout);
    if (!resumen) {
      return {
        status: "skip",
        detail:
          "el CLI no devolvió el resumen de la consulta: no se puede saber si la ventana vino completa",
      };
    }

    const recorte = recorteDe(resumen);
    if (recorte) return { status: "fail", detail: recorte };

    return { status: "ok", lineas: lineasDeLog(stdout) };
  } catch (error) {
    const detalle = String(error?.stderr || error?.message || error)
      .trim()
      .split("\n")
      .slice(-3)
      .join(" · ");
    return { status: "skip", detail: `vercel logs falló: ${detalle.slice(0, 300)}` };
  }
}

/**
 * Una sola llamada con la ventana y sus filas: o se guarda la ventana y se
 * suman las filas, o no se guarda nada. Sin troceo, porque una ventana marcada
 * por el primer lote dejaba los demás sin la guarda que justifica marcarla.
 *
 * Cero no es un error: es que esa ventana ya estaba agregada.
 */
async function enviarFilas(filas, ventana) {
  const respuesta = await fetch(`${URL_SUPABASE}/rest/v1/rpc/record_csp_reports`, {
    method: "POST",
    headers: {
      apikey: CLAVE_SUPABASE,
      Authorization: `Bearer ${CLAVE_SUPABASE}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      p_filas: filas,
      p_desde: ventana.desde.toISOString(),
      p_hasta: ventana.hasta.toISOString(),
    }),
    signal: AbortSignal.timeout(20_000),
  });

  if (!respuesta.ok) {
    const detalle = (await respuesta.text()).slice(0, 300).replace(/\s+/g, " ");
    throw new Error(`record_csp_reports respondió ${respuesta.status}: ${detalle}`);
  }

  const tocadas = await respuesta.json().catch(() => null);
  if (!Number.isInteger(tocadas)) {
    throw new Error("record_csp_reports no devolvió un número de filas");
  }
  return tocadas;
}

function imprimirTabla(filas) {
  const ordenadas = [...filas].sort((a, b) => b.count - a.count);
  const visibles = ordenadas.slice(0, 20);

  console.log(
    `[csp-agregado] ${filas.length} filas (día · directiva · bloqueado → documento · count)`,
  );
  for (const fila of visibles) {
    console.log(
      `  ${fila.dia}  ${fila.directiva}  ${fila.blocked_origen} → ${fila.document_origen}  ×${fila.count}`,
    );
  }
  if (ordenadas.length > visibles.length) {
    console.log(`  … y ${ordenadas.length - visibles.length} más`);
  }
}

async function main() {
  const valorDe = (nombre) => {
    const indice = process.argv.indexOf(nombre);
    return indice === -1 ? null : (process.argv[indice + 1] ?? null);
  };

  const entrada = valorDe("--entrada");
  const ventana = valorDe("--ventana");
  const fija = ventanaDe(valorDe("--desde"), valorDe("--hasta"));
  const seco = process.argv.includes("--dry-run");

  if ([entrada, ventana, fija].filter(Boolean).length !== 1) {
    console.error(
      `${USO}\n(el origen es obligatorio y sólo uno: --entrada, --ventana, o --desde con --hasta)`,
    );
    process.exitCode = 2;
    return;
  }

  let lineas;
  if (entrada) {
    const salida = await leerEntrada(entrada);
    const recorte = recorteDe(resumenDeLog(salida));
    if (recorte) {
      console.log(
        `[csp-agregado] FALLO · el volcado viene recortado (${recorte}): el total sería el de un trozo, no el del periodo`,
      );
      process.exitCode = 1;
      return;
    }
    lineas = lineasDeLog(salida);
  } else {
    const logs = await leerVentana(ventana, fija);
    if (logs.status !== "ok") {
      const rojo = logs.status === "fail";
      console.log(
        rojo
          ? `[csp-agregado] FALLO · ${logs.detail}: el total sería el de un trozo, no el del periodo. Usa una ventana más corta o un volcado completo con --entrada`
          : `[csp-agregado] SIN VERIFICAR · ${logs.detail}`,
      );
      process.exitCode = rojo ? 1 : 2;
      return;
    }
    lineas = logs.lineas;
  }

  // Con ventana fija, una línea sin fecha se cuenta al cierre de la ventana: el
  // rango de la consulta ya garantiza que es de esa hora, y así no cae en el día
  // de hoy —que con una pasada de madrugada sería el día equivocado—.
  const { entradas, sinFecha, ventana: delVolcado } = informesDeLineas(lineas, fija?.hasta);
  const cubierta = fija ?? delVolcado;
  const filas = agregar(entradas);

  console.log(`[csp-agregado] ${entradas.length} informes en ${lineas.length} líneas`);
  if (sinFecha > 0) {
    console.log(
      `[csp-agregado] ${sinFecha} informes sin fecha: se cuentan ${fija ? "al cierre de la ventana" : "al día de hoy"}`,
    );
  }

  if (filas.length === 0) {
    console.log("[csp-agregado] OK · ninguna línea [csp-report]: no hay nada que escribir");
    return;
  }

  if (!cubierta) {
    console.log(
      "[csp-agregado] SIN VERIFICAR · ningún informe trae fecha, así que no hay ventana que identificar: sin ventana no se puede impedir contar dos veces el mismo periodo. Usa --desde y --hasta si sabes qué rango has pedido",
    );
    process.exitCode = 2;
    return;
  }

  imprimirTabla(filas);
  console.log(
    `[csp-agregado] ventana ${cubierta.desde.toISOString()} .. ${cubierta.hasta.toISOString()}`,
  );

  if (seco) {
    console.log("[csp-agregado] OK · --dry-run: no se ha escrito en Supabase");
    return;
  }

  if (!URL_SUPABASE || !CLAVE_SUPABASE) {
    console.log("[csp-agregado] SIN VERIFICAR · faltan SUPABASE_URL y/o SUPABASE_SERVICE_ROLE_KEY");
    console.error("  (usa --dry-run si sólo querías ver el agregado)");
    process.exitCode = 2;
    return;
  }

  try {
    const tocadas = await enviarFilas(filas, cubierta);
    if (tocadas === 0) {
      console.log(
        "[csp-agregado] OK · esa ventana ya estaba agregada: no se ha escrito nada (repetir una pasada no suma)",
      );
      return;
    }
    console.log(`[csp-agregado] OK · ${tocadas} filas tocadas en csp_reports_daily`);
  } catch (error) {
    const motivo = error instanceof Error ? error.message : String(error);
    console.log(`[csp-agregado] FALLO · ${motivo}`);
    process.exitCode = 1;
  }
}

// El test importa las funciones puras de este fichero, así que `main()` no puede
// correr al cargarlo; de ahí el guard, igual que en `verify-production.mjs`. El
// workflow lo invoca por su ruta exacta, que es el único caso que entra.
if (process.argv[1] && process.argv[1].endsWith("csp-agregador.mjs")) {
  main().catch((error) => {
    console.error(
      `[csp-agregado] SIN VERIFICAR · ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 2;
  });
}
