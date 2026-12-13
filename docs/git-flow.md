# Git flow y trabajo con agentes · Lucky Manager

Para: quien programa en el proyecto (la dueña o un desarrollador) y los agentes de Claude Code.
Fecha: 2026-12-11.

## Ramas

| Rama | Para qué | Sale de | Se une a |
|---|---|---|---|
| `main` | Lo que está en producción. Cada punto es una versión con etiqueta (`v0.1.0`). | — | — |
| `develop` | Integración: lo que irá en la próxima versión. | `main` | — |
| `feature/<nombre>` | Una funcionalidad nueva. | `develop` | `develop` (Pull Request) |
| `bugfix/<nombre>` | Un error que no es urgente. | `develop` | `develop` (Pull Request) |
| `release/<versión>` | Preparar una versión: últimos ajustes y número de versión. | `develop` | `main` y `develop` |
| `hotfix/<nombre>` | Error urgente en producción. | `main` | `main` y `develop` |

Reglas:
- Nunca se trabaja ni se hace commit directo en `main` ni en `develop`.
- Una rama = una funcionalidad con su spec en `docs/specs/<feature>.md`.
- Nombres en minúsculas y con guiones: `feature/notificaciones-whatsapp`.
- `develop` y `main` se protegen en GitHub (ver «Subir a GitHub», paso 4).

## Mensajes de commit y Pull Requests
Se escriben **en inglés**: el mensaje del commit, y el título y la descripción del Pull Request.

Formato `type: summary in English`, en imperativo, donde `type` es `feat`, `fix`, `docs`, `test`, `refactor` o `chore`.
Ejemplos: `feat: add WhatsApp payment reminders`, `fix: avoid duplicate charges for the same period`.

El título del PR usa el mismo formato y la descripción sigue la plantilla `.github/pull_request_template.md`.

## Ciclo de una funcionalidad (con comandos)

```
git switch develop
git pull                                   # solo si ya hay remoto
git switch -c feature/<nombre>
# ...trabajo (con o sin agentes), npm test en verde...
git add <archivos>
git commit -m "feat: <summary>"
git push -u origin feature/<nombre>        # lo hace la persona
# En GitHub: Pull Request hacia develop; CI (npm test) debe estar en verde.
```

Versión y hotfix:

```
# Versión
git switch -c release/0.2.0 develop
# ajustes finales, subir "version" en package.json
git switch main    && git merge --no-ff release/0.2.0 && git tag v0.2.0
git switch develop && git merge --no-ff release/0.2.0
git branch -d release/0.2.0

# Hotfix
git switch -c hotfix/<nombre> main
# arreglo + prueba
git switch main    && git merge --no-ff hotfix/<nombre> && git tag v0.2.1
git switch develop && git merge --no-ff hotfix/<nombre>
git branch -d hotfix/<nombre>
```

Usamos los comandos de `git` directamente; no hace falta instalar la extensión `git-flow`.

## Trabajo con agentes

El equipo está en `.claude/agents/`:

| Agente | Rol | Modelo | Puede escribir |
|---|---|---|---|
| `orchestrator` | Planifica, reparte y comprueba. Es el agente principal. | opus | Nada (solo lee) |
| `implementer` | Cambia código y documentación. | sonnet | `src/`, `views/`, `public/`, `scripts/`, `docs/` |
| `tester` | Escribe y ejecuta pruebas. | haiku | Solo `test/` (lo impone `.claude/hooks/tests-only.js`) |
| `reviewer` | Revisa con ojos frescos. | sonnet (esfuerzo alto) | Nada (solo lee) |

Para la UI, `implementer` comprueba sus pantallas en el navegador con Playwright (decisión T13). Hace falta tener ese servidor MCP configurado en el PC; para verlo: `claude mcp list`.

Cómo arrancar:

```
claude --agent orchestrator
```

Flujo: spec → `implementer` → `tester` → `reviewer` → (máx. 2 vueltas de correcciones) → la persona hace el commit y el Pull Request.

Reglas de los agentes con git:
- **Ningún agente hace commit ni push.** El orquestador no tiene Bash; el implementer y el tester tienen la orden de no hacerlo. `git push` además pide confirmación en `.claude/settings.json` y el push forzado está bloqueado.
- El orquestador comprueba en qué rama está el trabajo y se detiene si es `main` o `develop`.
- Los agentes no leen `.env` (bloqueado en la configuración).

### Dos funcionalidades a la vez: worktrees
Cada funcionalidad en su propia carpeta y rama, para que los agentes no se pisen:

```
git worktree add .claude/worktrees/<nombre> -b feature/<nombre> develop
cd .claude/worktrees/<nombre>
npm install        # cada worktree tiene su propio node_modules
claude --agent orchestrator
```

Al terminar y fusionar: `git worktree remove .claude/worktrees/<nombre>`.
La carpeta `.claude/worktrees/` está en `.gitignore`. Un worktree no comparte `.env` ni `data/`: copia `.env` a mano si lo necesitas.

## Hook de git: `npm install` automático

`npm install` configura solo `core.hooksPath` hacia `scripts/githooks/` (script `prepare`): no hay que hacer nada aparte después de clonar el repositorio o de crear un worktree nuevo. Desde ahí, los hooks `post-checkout` y `post-merge` corren `npm install` cuando `package.json` o `package-lock.json` cambiaron al cambiar de rama o al hacer `git pull`/merge, para no quedarse con dependencias viejas (decisión T12 en [decisiones.md](decisiones.md)). Si falla, avisa en la consola pero no bloquea el checkout ni el pull: córrelo a mano con `npm install`.

## Subir a GitHub (una sola vez)

1. En github.com, crear un repositorio **privado** vacío (sin README, sin `.gitignore`) llamado `lucky-manager`. Privado porque el proyecto trata datos de menores de edad.
2. Conectarlo y subir las dos ramas:
   ```
   git remote add origin https://github.com/<usuario>/lucky-manager.git
   git push -u origin main
   git push -u origin develop
   ```
3. En GitHub → Settings → Branches, poner `develop` como rama por defecto.
4. Settings → Branches → agregar reglas de protección para `main` y `develop`: exigir Pull Request y que pase el chequeo `test` del CI (`.github/workflows/ci.yml`).
5. Antes del primer push, revisar `git ls-files` y confirmar que no aparece `.env`, `data/` ni nada con nombres reales de estudiantes o tutores.

## Integración continua (CI)
El archivo `.github/workflows/ci.yml` corre `npm ci` y `npm test` con Node 22 en cada push a `main` o `develop` y en cada Pull Request hacia ellas. El resultado aparece en la pestaña Actions y en el propio PR. GitHub Actions se activó en el repositorio el 2026-12-12.

## Fuera de alcance
- Despliegue automático al servidor.
- Firmar commits.
- Extensión `git-flow` y herramientas de release automáticas.

## Preguntas abiertas
- ¿El repositorio lo crea la dueña (con su cuenta) o la academia (organización)? Define quién es el propietario de `main`.
- ¿Quién aprueba los Pull Requests si trabaja una sola persona? Hoy: la propia dueña, con el chequeo de CI y el `reviewer` como apoyo.
