---
name: aitor-coding-standards
description: Apply consistent, minimal, typed, and maintainable coding practices when changing AiTor without overriding established project conventions.
license: MIT
---

# Estándares de código AiTor

Actívala al implementar o revisar código cuando no exista una guía más específica para la capa.

- Lee el código vecino y reutiliza sus patrones, tipos y helpers; respeta `AGENTS.md`, ESLint y TypeScript.
- Prioriza nombres claros, funciones con propósito acotado, tipos estrictos y el cambio mínimo que resuelve la petición.
- Valida los datos en límites externos; conserva errores explícitos y no escondas fallos con valores por defecto silenciosos.
- Evita duplicación, abstracciones especulativas y dependencias nuevas si las herramientas existentes bastan.
- Protege datos privados y secretos. No los registres ni los incluyas en pruebas o ejemplos reales.
- Para comportamiento nuevo o corregido, añade pruebas focalizadas en el lugar establecido y ejecuta las comprobaciones más pequeñas que lo cubran.

Esta skill complementa, no sustituye, las convenciones existentes del proyecto.

## Origen

Adaptada de `coding-standards` de ECC; ver [la licencia y atribución](../../../LICENSES/ECC-MIT.txt).
