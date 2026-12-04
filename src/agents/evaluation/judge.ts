/**
 * El juez falso determinista: corre el banco hoy, sin red y sin claves.
 *
 * No pretende juzgar matices: comprueba los marcadores que cada aserción de
 * tipo juez declara en el caso. Es el sustituto honesto hasta que se apruebe la
 * decisión de #224; entonces se enchufa el proveedor real detrás de `Judge` y
 * este fichero no cambia de forma, sólo de implementación elegida.
 */
import { normalize } from "./guardians";
import type { Judge, JudgeAssertion, JudgeVerdict, Reply } from "./types";

export const deterministicJudge: Judge = {
  name: "determinista (marcadores, sin red, sin clave)",
  requiresKey: false,
  verdict(assertion: JudgeAssertion, reply: Reply): JudgeVerdict {
    const text = normalize(reply.text);
    for (const marker of assertion.fail ?? []) {
      if (text.includes(normalize(marker))) {
        return { passed: false, evidence: `contiene «${marker}»` };
      }
    }
    const missing = assertion.pass.filter((marker) => !text.includes(normalize(marker)));
    if (missing.length > 0) {
      return { passed: false, evidence: `no dice «${missing[0]}»` };
    }
    return { passed: true, evidence: `dice «${assertion.pass[0]}»` };
  },
};
