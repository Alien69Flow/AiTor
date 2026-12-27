---
name: agent-evaluation
description: Define reproducible capability and regression checks for changes to AiTor agents, retrieval, workflows, or prompts.
license: MIT
---

# Evaluación de agentes

Actívala cuando cambie el comportamiento de un agente, una skill, recuperación RAG o un workflow.

1. Antes del cambio, define tareas representativas y criterios observables de aprobado/fallo. Incluye al menos un caso límite o una pregunta fuera de dominio cuando corresponda.
2. Reutiliza el banco y los evaluadores existentes en `src/agents/evaluation/`, además de las pruebas relacionadas. No dupliques infraestructura de evaluación.
3. Prefiere comprobaciones deterministas para contratos, citas, permisos, límites de pasos y salidas estructuradas. Usa revisión humana para calidad abierta que no se pueda medir con seguridad.
4. Usa fixtures sintéticos y los mismos criterios para comparar el comportamiento anterior y el nuevo. No envíes secretos ni datos privados a un evaluador externo.
5. Ejecuta las pruebas pertinentes y registra qué casos pasaron, fallaron o no se pudieron verificar. No conviertas una puntuación agregada en prueba de que cada requisito se cumple.

Consulta [el banco de evaluación](../../../docs/banco-evaluacion.md) y [la suite](../../../docs/suite-evaluacion.md) antes de añadir casos.

## Origen

Adaptada de `eval-harness` de ECC; ver [la licencia y atribución](../../../LICENSES/ECC-MIT.txt).
