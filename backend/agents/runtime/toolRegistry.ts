/**
 * Vive en `api/_shared/agentRuntime/toolRegistry.ts`.
 *
 * El motor se mudo alli porque `tests/api/edge-functions.test.ts` prohibe que
 * una ruta de `api/` importe codigo de fuera de `api/` (Vercel empaqueta la
 * funcion con lo que cuelga de `api/`), y `POST /api/agent` es el primer sitio
 * donde este runtime corre de verdad. Esta ruta se conserva como re-export
 * para no romper a los agentes de `backend/` que ya la importaban: no hay
 * implementacion duplicada.
 */
export * from "../../../api/_shared/agentRuntime/toolRegistry.js";
