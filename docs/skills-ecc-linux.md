# Skills de ECC en AiTor (Linux)

AiTor incorpora una selección de skills portables del proyecto [ECC](https://github.com/Alien69Flow/ECC), adaptadas para sus agentes. Están versionadas en `.agents/skills/` y no requieren una instalación global ni dependencias de Node:

```bash
cd /ruta/a/AiTor
find .agents/skills -mindepth 2 -name SKILL.md -print
```

Abre la raíz de AiTor en un agente de código que admita el formato Agent Skills y que lea `.agents/skills/`. Si el agente ya tenía abierto el repo, vuelve a cargar la ventana/sesión. Estas instrucciones ayudan al agente de desarrollo; **no** se despliegan dentro de la web ni activan agentes de `backend/`.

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

Se adaptaron cuatro flujos de ECC: diagnóstico de fallos de agentes, investigación con citas, revisión estática de configuración MCP y evaluación de agentes. No se copiaron los instaladores, hooks ni configuraciones específicas de otros clientes. La atribución y licencia MIT están en [`LICENSES/ECC-MIT.txt`](../LICENSES/ECC-MIT.txt).
