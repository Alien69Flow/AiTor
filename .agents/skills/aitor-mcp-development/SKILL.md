---
name: aitor-mcp-development
description: Design and troubleshoot AiTor Model Context Protocol servers and tools with explicit schemas, bounded effects, and safe transport behavior.
license: MIT
---

# Desarrollo MCP

Actívala al añadir o modificar servidor, herramienta, recurso o prompt MCP.

- Confirma si el proyecto necesita cliente, servidor o sólo configuración estática; revisa primero `api/mcp.ts` y `docs/mcp.md`.
- Define nombres, descripciones y esquemas de entrada tipados y estrictos; valida también dentro del servidor.
- Limita permisos y efectos de cada herramienta. Lectura/escritura/despliegue deben ser distinguibles y las acciones de alto impacto requerir confirmación.
- Diseña errores explícitos, timeouts, cancelación y respuestas acotadas; no devuelvas secretos ni volúmenes ilimitados.
- Fija selectores de paquetes externos y revisa la configuración sin ejecutar servidores MCP no confiables.
- Añade pruebas de esquema, autorización, errores y compatibilidad del cliente.

## Origen

Adaptada de `mcp-server-patterns` de ECC; ver [la licencia y atribución](../../../LICENSES/ECC-MIT.txt).
