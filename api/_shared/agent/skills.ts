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
  const parts = path.split("/").filter(Boolean);
  const name = parts.pop() ?? path;
  if (name === "SKILL.md" && parts.length > 0) return parts[parts.length - 1];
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

/** Herramientas declaradas, sin repetir. */
export function declaredTools(markdown: string): string[] {
  const found: string[] = [];
  const all = lines(markdown);
  const add = (raw: string) => {
    const name = toolName(raw.replace(/^[-*+] +/, ""));
    if (name && !found.includes(name)) found.push(name);
  };

  const fin = all[0] === "---" ? all.indexOf("---", 1) : -1;
  for (let i = 1; i < (fin > 0 ? fin : 1); i += 1) {
    const linea = all[i];
    if (!linea.startsWith("tools:")) continue;
    const valor = linea.slice(6).trim();
    if (valor === "") {
      for (let j = i + 1; j < fin && all[j].startsWith("-"); j += 1) add(all[j]);
      continue;
    }
    for (const item of valor.split(",")) add(item);
  }

  let enSeccion = false;
  for (const linea of all) {
    if (linea.startsWith("#")) {
      enSeccion = linea.toLowerCase().replace(/#/g, "").trim() === "herramientas";
      continue;
    }
    if (enSeccion) add(linea);
  }
  return found;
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
