import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  SkillFormatError,
  UnknownSkillToolError,
  createSkillRegistry,
  loadSkills,
  parseFrontmatter,
  parseSkill,
  validateSkills,
} from "./skills.js";

/** Vitest arranca con la raíz del repo como directorio de trabajo. */
const SKILLS_DIR = resolve(process.cwd(), ".agents", "skills");

function caughtBy(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return null;
}

describe("parseFrontmatter", () => {
  it("lee escalares y listas en línea", () => {
    const { data, body } = parseFrontmatter("---\nid: demo\ntools: [a.b, c.d]\n---\n# Título\n");
    expect(data.id).toBe("demo");
    expect(data.tools).toEqual(["a.b", "c.d"]);
    expect(body).toBe("# Título");
  });

  it("devuelve el cuerpo entero cuando no hay frontmatter", () => {
    const { data, body } = parseFrontmatter("# Solo cuerpo\n\nTexto.");
    expect(data).toEqual({});
    expect(body).toBe("# Solo cuerpo\n\nTexto.");
  });

  it("rompe con una línea sin dos puntos", () => {
    expect(caughtBy(() => parseFrontmatter("---\nesto no vale\n---\n"))).toBeInstanceOf(SkillFormatError);
  });
});

describe("parseSkill", () => {
  it("deduce id del fichero y nombre del H1 sin frontmatter", () => {
    const skill = parseSkill("# Security Auditor Agent\n\nTexto.", "/repo/.agents/skills/security-auditor.md");
    expect(skill.id).toBe("security-auditor");
    expect(skill.name).toBe("Security Auditor Agent");
    expect(skill.tools).toEqual([]);
    expect(skill.pendingTools).toEqual([]);
  });

  it("lee la skill con frontmatter del repositorio", () => {
    const source = readFileSync(join(SKILLS_DIR, "knowledge-curator.md"), "utf8");
    const skill = parseSkill(source, "knowledge-curator.md");
    expect(skill.id).toBe("knowledge-curator");
    expect(skill.tools).toEqual(["knowledge.lookup"]);
    expect(skill.pendingTools).toEqual(["knowledge.ingest"]);
    expect(skill.triggers.length).toBeGreaterThan(0);
    expect(skill.body).toContain("# Knowledge Curator");
  });

  it("rompe con un id que no es slug", () => {
    expect(caughtBy(() => parseSkill("---\nid: No Valido\n---\n# X\n", "x.md"))).toBeInstanceOf(SkillFormatError);
  });
});

describe("loadSkills", () => {
  it("carga las tres skills del repositorio", () => {
    const ids = loadSkills(SKILLS_DIR).map((skill) => skill.id);
    expect(ids).toContain("security-auditor");
    expect(ids).toContain("social-media-manager");
    expect(ids).toContain("knowledge-curator");
  });

  it("el registro se puede consultar", () => {
    const registry = createSkillRegistry(loadSkills(SKILLS_DIR));
    const described = registry.describe();
    expect(described.find((skill) => skill.id === "knowledge-curator")?.tools).toEqual(["knowledge.lookup"]);
    expect(registry.get("security-auditor")?.name).toBe("Security Auditor Agent");
  });

  it("rompe si hay dos skills con el mismo id", () => {
    const registry = createSkillRegistry([parseSkill("---\nid: dup\n---\n# A\n", "a.md")]);
    expect(caughtBy(() => registry.register(parseSkill("---\nid: dup\n---\n# B\n", "b.md")))).toBeInstanceOf(
      SkillFormatError,
    );
  });
});

describe("validateSkills", () => {
  it("pasa cuando todas las herramientas declaradas existen", () => {
    expect(caughtBy(() => validateSkills(loadSkills(SKILLS_DIR), ["knowledge.lookup"]))).toBeNull();
  });

  it("falla nombrando la herramienta que no existe", () => {
    const skills = [parseSkill("---\nid: rota\ntools: [ghost.tool]\n---\n# Rota\n", "rota.md")];
    const error = caughtBy(() => validateSkills(skills, ["knowledge.lookup"]));
    expect(error).toBeInstanceOf(UnknownSkillToolError);
    expect((error as UnknownSkillToolError).skillId).toBe("rota");
    expect((error as UnknownSkillToolError).missing).toEqual(["ghost.tool"]);
    expect((error as Error).message).toContain("ghost.tool");
  });

  it("carga un directorio temporal con una skill rota", () => {
    const directory = mkdtempSync(join(tmpdir(), "aitor-skills-"));
    try {
      writeFileSync(join(directory, "broke.md"), "---\nid: broke\ntools: [nope.tool]\n---\n# Broke\n", "utf8");
      const skills = loadSkills(directory);
      expect(skills).toHaveLength(1);
      const error = caughtBy(() => validateSkills(skills, ["knowledge.lookup"]));
      expect(error).toBeInstanceOf(UnknownSkillToolError);
      expect((error as UnknownSkillToolError).missing).toEqual(["nope.tool"]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
