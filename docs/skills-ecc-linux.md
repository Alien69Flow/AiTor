# Biblioteca de skills ECC en AiTor (Linux)

AiTor incorpora una biblioteca curada de skills portables del proyecto [ECC](https://github.com/Alien69Flow/ECC), adaptadas al stack, documentación y límites de seguridad reales del repo. No es una copia íntegra de ECC: sus 72 agentes, 99 comandos, 122 packs de reglas y 10 hooks incluyen integraciones específicas de clientes que no se activarían por copiarlos a AiTor. La biblioteca toma los flujos reutilizables y evita simulaciones de instalación. Las skills están versionadas en `.agents/skills/` y no requieren instalación global ni dependencias de Node:

```bash
cd /ruta/a/AiTor
find .agents/skills -type f -name '*.md' -print
```

## Qué aporta la biblioteca

Las skills previas específicas de investigación de AiTor, depuración, MCP estático y evaluación se mantienen junto con una biblioteca ampliada para:

- **Ingeniería del producto:** planificación, impacto de cambios, estándares, arquitectura API, patrones de backend y frontend.
- **Agentes y datos:** diseño RAG, evaluación y recuperación con evidencia, configuración/desarrollo MCP y revisión de fallos.
- **Calidad y seguridad:** threat modeling, pruebas, verificación, revisión de código, documentación y consulta de documentación oficial.
- **Trabajo de dominio:** investigación de mercado, redacción multicanal y guía de Node/Bun.

Cada skill tiene una instrucción de uso enfocada al repo y atribución/licencia MIT en [`LICENSES/ECC-MIT.txt`](../LICENSES/ECC-MIT.txt). El cargador de metadatos admite la estructura anidada `nombre/SKILL.md` y los documentos planos que ya existían. Para usar las instrucciones, abre la raíz de AiTor en un agente de código que admita Agent Skills y lea `.agents/skills/`; si ya estaba abierto, recarga su sesión.

Importante: añadir una skill al repositorio no la convierte automáticamente en una herramienta ejecutable por el bot web. El runtime de producción no carga estos documentos como prompts; la web, Telegram y los agentes de `backend/` siguen limitados a lo que está implementado y desplegado. Estas skills sirven al agente de desarrollo que trabaja sobre el repo y su catálogo/metadatos, no crean por sí solas nuevas capacidades del chatbot.

## Si quieres instalar ECC en Claude Code

Los comandos `/plugin ...` son órdenes internas de Claude Code: se escriben en la interfaz de Claude Code, **no** en Bash. En Linux, abre una terminal y comprueba Node.js 18+, npm, Git y Claude Code:

```bash
node --version
npm --version
git --version
claude --version
```

Después ejecuta el asistente de ECC desde la terminal:

```bash
npx ecc-universal@2.2.3 setup
```

Este comando configura el plugin de Claude Code en el ámbito que elijas; no copia ECC a AiTor. Para Codex/Kimi u otra combinación de los destinos guiados:

```bash
npx ecc-universal@2.2.3 install --guided
```

Para comprobar la instalación, inicia una sesión nueva de Claude Code y ejecuta `/plugin list` **dentro de Claude Code**. Si `npx` no existe, instala Node.js y npm con el gestor de paquetes/documentación oficial de tu distribución y abre una terminal nueva. Evita `sudo npx`; un error de permisos no se corrige instalando paquetes globales como root.

Si un comando termina sin cambios, confirma primero qué método usaste, qué agente quieres configurar y si esperabas instalar ECC en AiTor o en el propio cliente. No combines el plugin nativo con una instalación manual completa en el mismo cliente: puede duplicar skills y hooks.

## Componentes portados y licencia

Se adaptaron 18 flujos de ECC para AiTor:

| Área | Skills AiTor | Flujos ECC de origen |
|---|---|---|
| Producto y código | `aitor-capability-planning`, `aitor-change-impact`, `aitor-coding-standards`, `aitor-api-design`, `aitor-backend-patterns`, `aitor-frontend-patterns`, `aitor-bun-runtime` | `product-capability`, `change-impact`, `coding-standards`, `api-design`, `backend-patterns`, `frontend-patterns`, `bun-runtime` |
| Agentes y MCP | `aitor-rag-engineering`, `aitor-mcp-development`, `aitor-testing`, `aitor-verification`, `aitor-quality-review` | `rag-pipeline-reviewer` + `eval-harness`, `mcp-server-patterns`, `tdd-workflow` + `e2e-testing`, `verification-loop`, `code-reviewer` + `silent-failure-hunter` + `agent-evaluator` |
| Investigación y contenido | `aitor-documentation-lookup`, `aitor-research`, `aitor-market-research`, `aitor-content-engine` | `documentation-lookup`, `deep-research`, `market-research`, `content-engine` + `brand-voice` |
| Seguridad y mantenimiento | `aitor-security-review`, `aitor-docs-governance` | `security-review`, `docs-governance` |

También se conservan las cuatro skills del cambio inicial (`agent-debugging`, `evidence-research`, `mcp-config-review`, `agent-evaluation`) y las dos skills nativas de AiTor. Se revisó el resto del repo ECC: sus agentes, comandos, reglas, hooks e instaladores apuntan a herramientas/harnesses concretos o ejecutarían acciones fuera del runtime disponible de AiTor, por lo que no se copiaron a ciegas. La atribución y licencia MIT están en [`LICENSES/ECC-MIT.txt`](../LICENSES/ECC-MIT.txt).
