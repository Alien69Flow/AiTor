/**
 * Cargador de skills.
 *
 * Una skill es un `.md` con frontmatter opcional. De ahí sale lo que el runtime
 * necesita saber: con qué nombre se presenta, qué herramientas declara usar y
 * con qué frases se activa. El cuerpo es contexto para el planificador, no se
 * interpreta.
 *
 * Formato (todo opcional; sin frontmatter se deduce del fichero y del H1):
 *
 *   ---
 *   id: knowledge-curator
 *   name: Knowledge Curator
 *   description: [...]
 *   tools: [knowledge.lookup]
 *   pending_tools: [knowledge.ingest]
 *   triggers: [que es la dao, tesoreria]
 *   ---
 *   # Título
 *
 * `tools` se valida contra el registro real: una skill que nombre una
 * herramienta inexistente rompe `validateSkills` en vez de fallar en
 * producción cuando el planificador la intente usar.
 */
import { readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";

export interface SkillDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly tools: readonly string[];
  readonly pendingTools: readonly string[];
  readonly triggers: readonly string[];
  readonly path: string;
  readonly body: string;
}

export class SkillFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkillFormatError";
  }
}

export class UnknownSkillToolError extends Error {
  readonly skillId: string;
  readonly missing: readonly string[];

  constructor(skillId: string, missing: readonly string[]) {
    super(`La skill "${skillId}" declara herramientas que no existen en el registro: ${missing.join(", ")}`);
    this.name = "UnknownSkillToolError";
    this.skillId = skillId;
    this.missing = missing;
  }
}

export interface Frontmatter {
  readonly data: Readonly<Record<string, string | readonly string[]>>;
  readonly body: string;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

function parseValue(raw: string): string | string[] {
  const value = raw.trim();
  if (value.startsWith("[") && value.endsWith("]")) {
    return value
      .slice(1, -1)
      .split(",")
      .map((part) => part.trim().replace(/^["']|[\"']$/g, ""))
      .filter(Boolean);
  }
  return value.replace(/^["']|[\"']$/g, "");
}

/** Separa el frontmatter del cuerpo. Sin frontmatter, el cuerpo es todo. */
export function parseFrontmatter(source: string): Frontmatter {
  const match = FRONTMATTER.exec(source);
  if (!match) return { data: {}, body: source.trim() };
  const data: Record<string, string | string[]> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf(":");
    if (separator === -1) throw new SkillFormatError(`Línea sin "clave: valor" en el frontmatter: ${trimmed}`);
    const key = trimmed.slice(0, separator).trim();
    if (!/^[a-z_]+$/.test(key)) throw new SkillFormatError(`Clave de frontmatter no válida: ${key}`);
    data[key] = parseValue(trimmed.slice(separator + 1));
  }
  return { data, body: source.slice(match[0].length).trim() };
}

function asList(value: string | readonly string[] | undefined): string[] {
  if (value === undefined) return [];
  const items = typeof value === "string" ? value.split(",") : value;
  return items.map((item) => item.trim()).filter(Boolean);
}

function firstHeading(body: string): string | null {
  const match = /^#\s+(.+)$/m.exec(body);
  return match ? match[1].trim() : null;
}

/** Interpreta un fichero de skill. */
export function parseSkill(source: string, path: string): SkillDefinition {
  const { data, body } = parseFrontmatter(source);
  const declaredId = typeof data.id === "string" ? data.id.trim() : "";
  const id = declaredId || basename(path).replace(/\.md$/i, "");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new SkillFormatError(`id de skill no válido: ${id}`);
  const declaredName = typeof data.name === "string" ? data.name.trim() : "";
  const name = declaredName || firstHeading(body) || id;
  const description = typeof data.description === "string" ? data.description.trim() : "";
  return {
    id,
    name,
    description,
    tools: asList(data.tools),
    pendingTools: asList(data.pending_tools),
    triggers: asList(data.triggers),
    path,
    body,
  };
}

export class SkillRegistry {
  private readonly skills = new Map<string, SkillDefinition>();

  register(skill: SkillDefinition): void {
    if (this.skills.has(skill.id)) throw new SkillFormatError(`skill duplicada: ${skill.id}`);
    this.skills.set(skill.id, skill);
  }

  get(id: string): SkillDefinition | undefined {
    return this.skills.get(id);
  }

  list(): SkillDefinition[] {
    return [...this.skills.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  /** Lo consultable: qué hay y con qué herramientas. */
  describe(): Array<{ id: string; name: string; description: string; tools: string[]; pendingTools: string[]; triggers: string[] }> {
    return this.list().map((skill) => ({
      id: skill.id,
      name: skill.name,
      description: skill.description,
      tools: [...skill.tools],
      pendingTools: [...skill.pendingTools],
      triggers: [...skill.triggers],
    }));
  }
}

/** Compara lo que declaran las skills con las herramientas que existen. */
export function validateSkills(skills: readonly SkillDefinition[], toolNames: Iterable<string>): void {
  const available = new Set(toolNames);
  for (const skill of skills) {
    const missing = skill.tools.filter((tool) => !available.has(tool));
    if (missing.length > 0) throw new UnknownSkillToolError(skill.id, missing);
  }
}

export function createSkillRegistry(skills: readonly SkillDefinition[]): SkillRegistry {
  const registry = new SkillRegistry();
  for (const skill of skills) registry.register(skill);
  return registry;
}

/** Lee un directorio de skills. Un fichero ilegible no se salta: rompe. */
export function loadSkills(directory: string): SkillDefinition[] {
  return readdirSync(directory)
    .filter((file) => file.toLowerCase().endsWith(".md"))
    .sort()
    .map((file) => {
      const path = join(directory, file);
      return parseSkill(readFileSync(path, "utf8"), path);
    });
}
