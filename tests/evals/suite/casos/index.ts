/**
 * Los seis casos, en orden. El runner no sabe nada de ellos: los recorre.
 *
 * Un caso nuevo entra con un fichero más y una línea aquí; si falta uno, la
 * suite lo nota antes que el documento.
 */
import type { Caso } from "../tipos";
import { e1 } from "./e1";
import { e2 } from "./e2";
import { e3 } from "./e3";
import { e4 } from "./e4";
import { e5 } from "./e5";
import { e6 } from "./e6";

export const casos: Caso[] = [e1, e2, e3, e4, e5, e6];
