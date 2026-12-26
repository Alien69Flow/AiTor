/**
 * Contratos de la capa de agentes de AI Tor.
 *
 * Hasta ahora una «skill» era sólo una regla de enrutado (`src/lib/ai-skills.ts`):
 * decidía a qué fuente ir, pero nada la ejecutaba ni devolvía resultado. Aquí se
 * fija lo que falta: un registro donde una skill se inscribe, un orquestador que
 * la despacha y una delegación a un sub-agente que responde con documentación
 * recuperada y citada.
 *
 * Todo es dato plano (sin clases ni frameworks) para probarlo sin red.
 */

/** Un fichero real del repositorio, con su ruta tal cual se cita. */
export interface ProjectDocument {
  path: string;
  text: string;
}

/** Trozo contiguo de un documento. Las líneas son 1-based e inclusivas. */
export interface Passage {
  source: string;
  startLine: number;
  endLine: number;
  text: string;
}

/** Un pasaje recuperado: la cita que sostiene la respuesta. */
export interface Citation extends Passage {
  score: number;
}

export interface KnowledgeBase {
  readonly documents: ProjectDocument[];
  /** Pasajes más relevantes para la pregunta, ya ordenados. */
  retrieve(question: string, limit?: (number) | undefined): Citation[];
}

/** Lo que el orquestador entrega al sub-agente para que trabaje. */
export interface DelegationTask {
  skillId: string;
  question: string;
  limit: number;
}

export interface SubAgentResult {
  subAgent: string;
  answer: string;
  citations: Citation[];
}

/** Un especialista al que la skill delega; devuelve su resultado al orquestador. */
export interface SubAgent {
  name: string;
  specialties: readonly string[];
  handle(task: DelegationTask, knowledge: KnowledgeBase): SubAgentResult;
}

export interface SubAgentRegistry {
  get(name: string): SubAgent | undefined;
  names(): string[];
}

export interface SkillTask {
  question: string;
  limit?: (number) | undefined;
}

/** Lo que el orquestador presta a la skill: por aquí sale la delegación. */
export interface SkillContext {
  delegate(subAgent: string, task: DelegationTask): SubAgentResult;
}

export interface SkillResult {
  answer: string;
  citations: Citation[];
}

export interface Skill {
  id: string;
  label: string;
  describes: string;
  matches(question: string): boolean;
  run(task: SkillTask, context: SkillContext): SkillResult;
}

export interface SkillRegistry {
  register(skill: Skill): void;
  list(): Skill[];
  /** Primera skill que reconoce la pregunta; null si ninguna lo hace. */
  resolve(question: string): Skill | null;
}

export type WorkflowStepName = "route" | "delegate" | "compose";

export interface WorkflowStep {
  step: WorkflowStepName;
  detail: string;
}

export interface DelegationRecord {
  subAgent: string;
  task: DelegationTask;
}

export interface WorkflowResult {
  /** Vacío cuando ninguna skill reconoce la pregunta. */
  skillId: string;
  answer: string;
  citations: Citation[];
  steps: WorkflowStep[];
  delegation: DelegationRecord | null;
}
