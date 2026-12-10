/** Cargador de skills de `.agents/skills/*.md`. */
export interface Skill {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly tools: readonly string[];
}

export interface SkillFile {
  readonly path: string;
  readonly source: string;
}

export function skillToolName(id: string): string {
  return "skill." + id;
}

export function skillIdFromPath(path: string): string {
  const name = path.split("/").pop() ?? path;
  return name.endsWith(".md") ? name.slice(0, -3) : name;
}

function lines(markdown: string): string[] {
  return markdown.split("\n").map((linea) => linea.trim());
}

/** Titulo: el primer `# ...`; si no hay, cadena vacia. */
export function readTitle(markdown: string): string {
  for (const linea of lines(markdown)) {
    if (linea.startsWith("# ")) return linea.slice(2).trim();
  }
  return "";
}

/** Primer parrafo de prosa: sin titulos, citas, tablas ni listas. */
export function readDescription(markdown: string): string {
  let inFence = false;
  for (const linea of lines(markdown)) {
    if (linea.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence || linea === "") continue;
    if (linea.startsWith("#") || linea.startsWith(">") || linea.startsWith("|")) continue;
    if (linea.startsWith("- ") || linea.startsWith("* ")) continue;
    return linea;
  }
  return "";
}

/**
 * Un nombre de herramienta de una celda suelta: quita comillas invertidas,
 * corchetes y comas, y se queda con el primer testigo.
 */
export function toolName(raw: string): string {
  const limpio = raw
    .replace(/`/g, "")
    .replace(/\[|\]/g, "")
    .replace(/,/g, " ")
    .trim();
  return limpio.split(/ +/)[0] ?? "";
}

/**
 * Herramientas declaradas, sin repetir. Dos formas valen y ninguna es
 * obligatoria: `tools:` en el frontmatter (en línea o en bloque, con guiones)
 * y la sección `## Herramientas` con una por línea.
 */
export function declaredTools(markdown: string): string[] {
  const found = new Set<string>();
  const all = lines(markdown);
  const add = (raw: string) => {
    const name = toolName(raw.replace(/^[-*+] +/, ""));
    if (name) found.add(name);
  };

  const cierre = all[0] === "---" ? all.indexOf("---", 1) : -1;
  for (let i = 1; i < (cierre > 0 ? cierre : 1); i += 1) {
    if (!all[i].startsWith("tools:")) continue;
    const valor = all[i].slice(6).trim();
    if (valor) {
      for (const item of valor.split(",")) add(item);
      continue;
    }
    for (let j = i + 1; j < cierre && all[j].startsWith("-"); j += 1) add(all[j]);
  }

  let enSeccion = false;
  for (const linea of all) {
    if (linea.startsWith("#")) {
      enSeccion = linea.toLowerCase().replace(/#/g, "").trim() === "herramientas";
      continue;
    }
    if (enSeccion) add(linea);
  }

  return [...found];
}

export function parseSkill(id: string, markdown: string): Skill {
  const title = readTitle(markdown);
  return {
    id,
    title: title || id,
    description: readDescription(markdown),
    tools: declaredTools(markdown),
  };
}

export function loadSkills(files: readonly SkillFile[]): Skill[] {
  return files
    .filter((file) => file.path.endsWith(".md"))
    .map((file) => parseSkill(skillIdFromPath(file.path), file.source))
    .sort((a, b) => a.id.localeCompare(b.id));
}
