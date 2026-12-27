import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createRegistry, KNOWLEDGE_TOOL } from "../../api/agent";
import {
  assertDeclarations,
  missingDeclarations,
  registerSkills,
} from "../../api/_shared/agent/skill-checks";
import {
  declaredTools,
  loadSkills,
  parseSkill,
  skillToolName,
} from "../../api/_shared/agent/skills";

const SKILLS_DIR = resolve(process.cwd(), ".agents/skills");

function realSkills() {
  const files: string[] = [];
  const visit = (directory: string, prefix = "") => {
    for (const entry of readdirSync(resolve(SKILLS_DIR, directory), { withFileTypes: true })) {
      const relativePath = [prefix, entry.name].filter(Boolean).join("/");
      if (entry.isDirectory()) {
        visit(relativePath, relativePath);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        files.push(relativePath);
      }
    }
  };
  visit("");
  return loadSkills(
    files.map((name) => ({
      path: name,
      source: readFileSync(resolve(SKILLS_DIR, name), "utf8"),
    })),
  );
}

describe("loadSkills", () => {
  it("lee las skills del repositorio con su titulo y su descripcion", () => {
    const skills = realSkills();
    const ids = skills.map((skill) => skill.id);
    expect(ids).toContain("security-auditor");
    expect(ids).toContain("social-media-manager");
    expect(ids).toContain("aitor-api-design");
    expect(ids).toContain("aitor-rag-engineering");
    expect(ids).toContain("agent-debugging");
    for (const skill of skills) {
      expect(skill.title.length).toBeGreaterThan(0);
      expect(skill.description.length).toBeGreaterThan(0);
    }
  });

  it("ordena por id y descarta lo que no es .md", () => {
    const skills = loadSkills([
      { path: "zeta.md", source: "# Zeta\n\nUltima." },
      { path: "alfa.md", source: "# Alfa\n\nPrimera." },
      { path: "notas.txt", source: "x" },
    ]);
    expect(skills.map((skill) => skill.id)).toEqual(["alfa", "zeta"]);
  });

  it("usa el nombre de carpeta para las skills Agent Skills anidadas", () => {
    const skill = loadSkills([
      { path: "aitor-api-design/SKILL.md", source: "# Diseño de API\n\nDiseña contratos." },
    ]);
    expect(skill.map(({ id, title }) => ({ id, title }))).toEqual([
      { id: "aitor-api-design", title: "Diseño de API" },
    ]);
  });
});

describe("declaredTools", () => {
  it("lee el frontmatter con lista en linea", () => {
    const markdown = "---\ntools: [knowledge.lookup, league.read]\n---\n# Demo\n\nHace algo.";
    expect(declaredTools(markdown)).toEqual(["knowledge.lookup", "league.read"]);
  });

  it("lee la seccion Herramientas y se queda con el nombre", () => {
    const markdown = [
      "# Demo",
      "",
      "## Herramientas",
      "- `knowledge.lookup` -- busca en el corpus",
      "- skill.otra",
      "",
      "## Otra cosa",
      "- no.es.herramienta",
    ].join("\n");
    expect(declaredTools(markdown)).toEqual(["knowledge.lookup", "skill.otra"]);
  });

  it("una skill sin bloque de herramientas no declara nada", () => {
    expect(declaredTools("# Demo\n\nSolo prosa.")).toEqual([]);
  });
});

describe("registro", () => {
  it("describe() expone cada skill como herramienta de riesgo bajo", () => {
    const registry = createRegistry();
    registerSkills(registry, [parseSkill("demo", "# Demo\n\nHace algo.")]);
    const described = registry.describe();
    expect(described.map((tool) => tool.name)).toContain(KNOWLEDGE_TOOL);
    expect(described).toContainEqual({
      name: skillToolName("demo"),
      description: "Hace algo.",
      risk: "low",
      requiresApproval: false,
    });
  });

  it("no registra dos veces la misma skill", () => {
    const registry = createRegistry();
    const skill = parseSkill("demo", "# Demo\n\nHace algo.");
    registerSkills(registry, [skill]);
    registerSkills(registry, [skill]);
    expect(registry.describe().filter((tool) => tool.name === skillToolName("demo"))).toHaveLength(1);
  });
});

describe("declaraciones", () => {
  it("pasa cuando la herramienta declarada existe", () => {
    const registry = createRegistry();
    const skill = parseSkill("demo", `---\ntools: [${KNOWLEDGE_TOOL}]\n---\n# Demo\n\nHace algo.`);
    expect(() => assertDeclarations(registry, [skill])).not.toThrow();
  });

  it("falla si una skill declara una herramienta que no existe", () => {
    const registry = createRegistry();
    const skill = parseSkill("rota", "## Herramientas\n- npm.audit -- audita el arbol\n");
    expect(missingDeclarations(registry, [skill])).toEqual([{ skill: "rota", tool: "npm.audit" }]);
    expect(() => assertDeclarations(registry, [skill])).toThrow(/npm\.audit/);
  });

  it("las skills del repositorio no declaran nada que falte", () => {
    expect(() => assertDeclarations(createRegistry(), realSkills())).not.toThrow();
  });
});
