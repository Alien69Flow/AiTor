---
name: aitor-capability-planning
description: Turn an AiTor feature request into a scoped, implementation-ready plan grounded in the repository's actual architecture and deployment constraints.
license: MIT
---

# Planificación de capacidades AiTor

Actívala antes de funciones grandes, cambios transversales o peticiones ambiguas que afecten a más de una capa.

1. Convierte la petición en resultados observables y distingue lo que se pide de las soluciones imaginadas.
2. Comprueba la arquitectura real y el estado de despliegue en `AGENTS.md`, `ROADMAP.md`, pruebas y código. No presentes código escrito pero no desplegado como capacidad activa.
3. Identifica interfaces, límites de confianza, almacenamiento, permisos, impactos de coste y superficies afectadas.
4. Divide el trabajo en pasos pequeños con dependencias, archivos probables y comprobaciones concretas. Marca riesgos y decisiones no resueltas; pregunta antes de decisiones irreversibles.
5. Mantén el plan proporcional. Para cambios sencillos, implementa directamente en vez de crear un plan ceremonioso.

No afirmes que un plan equivale a implementación, despliegue o validación.

## Origen

Adaptada de `product-capability` de ECC; ver [la licencia y atribución](../../../LICENSES/ECC-MIT.txt).
