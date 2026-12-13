# Lucky Manager

- Antes de cualquier tarea en una sesión nueva, lee `HANDOFF.md` en la raíz del proyecto. Tiene el estado actual, las decisiones tomadas y las trampas conocidas.
- Cada feature nueva o cambio de comportamiento:
  - Crea o actualiza su spec en `docs/specs/<feature>.md` (reglas, criterios de aceptación, fuera de alcance, preguntas abiertas).
  - Agrega sus casos manuales a `docs/qa.md`.
  - Pasa las preguntas abiertas a la tabla de pendientes de `docs/decisiones.md`, y las decisiones tomadas a la sección que corresponda.
- Un guardián de contexto (`scripts/ctx-guard.js`, hooks en `.claude/settings.json`) mide el contexto y, al 80 %, crea un borrador en `docs/handoffs/` y pide completarlo. Si el borrador existe, complétalo en lugar de empezar de cero.
- Antes de que termine una sesión o al cerrar una feature, actualiza la sección «Estado» de `HANDOFF.md` y, si cambió el estado de una fase, `docs/estado.md`.
- Git flow (ver `docs/git-flow.md`): `main` = producción, `develop` = integración, y una rama `feature/<nombre>` por funcionalidad, creada desde `develop`. Nunca trabajes ni hagas commit directo en `main` ni en `develop`.
- Commits: solo cuando la dueña lo pida o autorice, siempre en una rama de trabajo, con formato `type: summary in English`. El título y la descripción de los Pull Requests también van en inglés. Nunca hagas `git push` sin que lo pida; nunca push forzado.
- Equipo de agentes en `.claude/agents/` (`orchestrator`, `implementer`, `tester`, `reviewer`). Para usarlo: `claude --agent orchestrator`. Los agentes no hacen commit ni push, y el `tester` solo escribe en `test/` (lo impone `.claude/hooks/tests-only.js`).
- La UI, la conversación y la documentación son en español; los commits y los Pull Requests, en inglés.
- No subas `.env` ni datos personales (nombres de estudiantes, tutores) a servicios externos.
