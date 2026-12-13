# HANDOFF · Lucky Manager

Leer esto primero en una sesión nueva. Está escrito para retomar sin releer todo el código.

## Qué es
Sistema de gestión para Lucky Academia de Inglés, basado en la propuesta «Propuesta-Sistema-Lucky.pdf» (dic 2026).
Carpeta: `C:\Users\noemi\lucky-manager`. Es repositorio git desde 2026-12-11 (ver Estado); no commitear ni hacer push sin que la dueña lo pida.
Idioma de la UI y de la conversación: español.

## Stack
- Node.js 22.15 (requiere >= 22.13), Express 5, EJS 3.1.10, express-session, qrcode.
- SQLite con el módulo integrado `node:sqlite` (sin compilar nada). Aviso ExperimentalWarning silenciado en scripts.
- Python NO está instalado en esta máquina.

## Cómo correrlo
```
npm install
npm run manage -- init
npm run manage -- crear-usuario admin admin "Nombre"   # pide contraseña por consola
npm run manage -- cambiar-password admin                # cambia la contraseña (y quita el bloqueo)
npm start                                                # http://localhost:3000
npm test                                                 # todas deben pasar (ver el total en la salida)
```
Variables en `.env.example`: PORT, LUCKY_DB, SESSION_SECRET, NODE_ENV, WEBHOOK_SECRET, QR_PROVIDER (mock|bisa), BISA_API_URL, BISA_API_KEY, PUBLIC_URL, COMPROBANTES_DIR (carpeta privada de los comprobantes; por defecto `data/comprobantes/`, junto a la base).

## Estado (última verificación)
- **2026-12-13 · Pruebas de comprobantes divididas por tema (rama `feature/dividir-pruebas-comprobantes`, worktree `.claude/worktrees/pruebas-comprobantes`, commit local sin push):** `test/comprobantes.test.js` pasa a cinco archivos `test/comprobantes-*.test.js` más `test/ayudas-comprobantes.js`; las 69 pruebas no cambian. `npm test`: 115 pasan, 0 fallan, 1 `todo`.
- **2026-12-12 · README con el equipo de agentes (rama `feature/readme-agentes`):** sección nueva con los 4 agentes, el flujo y los controles, para quien visite el repositorio público. Solo documentación.
- **2026-12-12 · UI nueva, fase 1 (rama `feature/ui-nueva`, con commit; falta subirla y abrir el PR a `develop`):** `styles.css`, menú lateral, campo, listado y ficha de estudiantes, sin cambios en `src/`. `tester` añadió `test/ui.test.js`; `reviewer` pidió cambios y se aplicaron. `npm test`: 115 pasan, 0 fallan, 1 `todo` (el docente ve el tutor en el listado: fallo anterior, espera decisión). Spec [docs/specs/ui-nueva.md](docs/specs/ui-nueva.md), decisión T14, QA 9.1–9.9 por ejecutar. **No empezar la fase 2 sin el visto bueno de la dueña.** Detalle: [docs/handoffs/2026-12-12-21-47-ff3009e5.md](docs/handoffs/2026-12-12-21-47-ff3009e5.md).
- **2026-12-12 · UI en el equipo de agentes (rama `feature/ui-nueva`, worktree `.claude/worktrees/ui-nueva`, sin commit):** `implementer` tiene reglas de UI y herramientas de Playwright (decisión T13), y sigue las maquetas de `docs/diseno/ui-nueva/` (24 pantallas, carpeta aún sin añadir a git; las pantallas todavía no se han cambiado). Los pasos para arrancar la app con base temporal se probaron desde la sesión principal; falta probar el agente en sí, en una sesión nueva. Visto de paso: a 360 px el menú superior ocupa cerca de un tercio de la pantalla.
- **2026-12-12 · Hook de git para `npm install` automático:** `scripts/githooks/` (`post-checkout`, `post-merge`), configurado solo vía el script `prepare` de `npm install`. Decisión T12. Rama `feature/git-hooks-npm-install`, sin fusionar todavía.
- **2026-12-11 · Pagos con comprobante (rama `feature/comprobantes`, worktree `.claude/worktrees/comprobantes`):** spec en [docs/specs/comprobantes.md](docs/specs/comprobantes.md), decisión N10 y casos QA 8.1–8.21. La dueña aceptó las recomendaciones de las preguntas 1 a 7 y 9 (fase 1: solo secretaría sube; se conserva QR/aviso con `modo_pago`; sin pagos parciales; 5 MB JPG/PNG/PDF; corregir aprobaciones va con la anulación de cobros; conservación 5 años; el respaldo incluye `data/comprobantes/`). **Sigue abierta la pregunta 8** (banco y cuenta o QR estático): no bloquea, los datos van en configuración (`datos_pago`). **Fase 1 implementada y con pruebas** (`test/comprobantes.test.js`; total en `npm test`) en la rama `feature/comprobantes`: commit `fbcb71d`, **PR #3 abierto hacia `develop` con el CI en verde, pendiente de que la dueña lo fusione** (`gh` y el navegador no tenían sesión). Falta añadir `COMPROBANTES_DIR` a `.env.example` (bloqueado para los agentes). Detalle y siguientes pasos: [docs/handoffs/2026-12-12-05-37-45a41dc8.md](docs/handoffs/2026-12-12-05-37-45a41dc8.md). Incluye subida privada (multer 2.5.0 en memoria), bandeja `/comprobantes`, aprobar/rechazar, `modo_pago` (`comprobantes`|`qr`) y `datos_pago` en Configuración. Casos QA 8.1–8.24 por ejecutar a mano. Decisión técnica T11.
- **2026-12-11 · Git flow y agentes:** el proyecto es ahora un repositorio git (ramas `main` y `develop`; trabajo en `feature/*`). Guía en [docs/git-flow.md](docs/git-flow.md), decisión T10. Equipo de agentes en `.claude/agents/` (`claude --agent orchestrator`); hook del tester en `.claude/hooks/tests-only.js`. CI en `.github/workflows/ci.yml`. **Remoto en GitHub (2026-12-12):** repositorio `NoemiCalizaya/lucky-manager` (**público**, comprobado el 2026-12-12; se creía privado), con `main` y `develop` subidas y `develop` como rama por defecto. Faltan la protección de ramas (paso 4 de `docs/git-flow.md`) y comprobar que el CI corre. Los agentes no hacen commit ni push. Detalle y siguientes pasos: [docs/handoffs/2026-12-12-02-17-b80fe16f.md](docs/handoffs/2026-12-12-02-17-b80fe16f.md).
- `.env` creado para pruebas en red local: `PUBLIC_URL=http://<IP-local-del-PC>:3000` (IP Wi-Fi del PC de la dueña; cambia si cambia la red), `SESSION_SECRET` aleatorio, `WEBHOOK_SECRET` vacío (aviso del banco deshabilitado), `QR_PROVIDER=mock`. No subir `.env` al repositorio.
- El servidor debe reiniciarse (`npm start`) para cargar `.env`. Probar siempre desde `http://<IP-local-del-PC>:3000`, no desde `localhost`, porque los QR de registro usan `PUBLIC_URL`.
- Base de datos `data/lucky.db` con datos de prueba: estudiante «Prueba» (ODI 1) con cobro pendiente de Bs 250, referencia `LKY202612000001`. Hay al menos un usuario administrador (la sesión está iniciada en la pantalla de cobros).
- Último borrador de handoff de sesión (contexto al 80 %): [docs/handoffs/2026-12-10-03-32-5e020dc6.md](docs/handoffs/2026-12-10-03-32-5e020dc6.md). Contiene pendientes de specs, QA y decisiones de costos y despliegue.
- Handoff de la sesión de materiales de inglés (contexto al 81 %, trabajo fuera del repositorio): [docs/handoffs/2026-12-10-17-25-b69acbb9.md](docs/handoffs/2026-12-10-17-25-b69acbb9.md). Pendiente: confirmar 20 o 30 preguntas y probar los PDF en Acrobat o Edge.
- Pendiente de probar: flujo completo del QR de registro desde el teléfono (`/registro/<token>` → solicitud pendiente → aprobación) y pagos (efectivo y aviso del banco con `WEBHOOK_SECRET`).
- Pruebas en `test/core.test.js`, `test/http.test.js`, `test/registro.test.js`, `test/ui.test.js` y `test/comprobantes-*.test.js` (ayudas en `test/ayudas-comprobantes.js`); correr `npm test` para el total.

## Hecho
- Fase 1: login con roles (admin, secretaria, docente), bloqueo tras 5 intentos, CSRF, registro de estudiantes con categoría ODI calculada por edad (4–16), tutores (varios, un responsable de pago, no se quita el último), listados por categoría, búsqueda, exportación CSV (`;` + BOM), configuración de categorías y fecha de referencia, recalcular categorías, auditoría.
- Fase 2: cobros mensuales con referencia única (`LKY` + AAAAMM + id), QR (mock), pago en efectivo, aviso del banco en `POST /api/pagos/notificacion` con `X-Webhook-Secret` e idempotente por `evento_id`, revisión de avisos con problemas, morosos y reportes.
- Registro por QR con aprobación obligatoria: enlaces con token y vigencia (`enlaces_registro`), formulario público `/registro/:token` (sin login, límite 5 envíos/15 min por IP, campo trampa, consentimiento), solicitudes pendientes (`solicitudes_registro`) que NO crean estudiantes ni cobros hasta aprobarlas; aprobar reutiliza `students.createStudent`.

## Pendiente (en orden sugerido)
1. Usuario admin inicial (lo crea el dueño del proyecto en su terminal).
2. `trust proxy` en Express si se despliega detrás de Nginx/proxy, para que el límite por IP use la IP real.
3. Despliegue: PUBLIC_URL con HTTPS, SESSION_SECRET real, respaldos de `data/lucky.db`. Sesiones en memoria (se pierden al reiniciar); límite por IP también en memoria.
4. Integración real con Bisa QR: `src/providers/qr.js` (BisaQrProvider lanza error a propósito). Falta documentación técnica y API Key del banco.
5. Fase 3 (no iniciada): notificaciones (WhatsApp/correo), grupos y asistencia, portal de padres.
6. Revisión legal del texto de consentimiento (datos de menores) por un asesor.
7. Confirmar montos reales: ODI 1 y 2 = Bs 250, ODI 3 = Bs 300 son ejemplos; día de vencimiento = 10.

## Decisiones tomadas (revisables)
- Docente: solo consulta de estudiantes, sin tutores ni datos médicos.
- Alergias y contacto de emergencia: visibles para admin y secretaría.
- Público nunca elige categoría; la asigna la edad. Solo admin/secretaría pueden corregirla manualmente (`categoria_manual`).
- Al aprobar una solicitud, la fecha de consentimiento del estudiante es la de la aprobación; la original queda en la solicitud.
- Rechazos conservan motivo y no se borran.
- ejs fijado en 3.1.10 (npm instaló 7.0.2 por error al principio).

## Mapa de archivos
- `src/app.js` — Express, middlewares, webhook del banco, manejo de errores. Orden: session → webhook → loadUser → `subidaAntesDeCsrf()` (solo `POST /cobros/:id/comprobantes`) → csrf → publicRouter → buildRouter.
- `src/routes.js` — rutas internas con login; monta `staffRouter()` después de `requireLogin`.
- `src/registro-routes.js` — rutas públicas de registro y rutas internas de enlaces/solicitudes.
- `src/comprobantes-routes.js` — bandeja, subida (multer en memoria), detalle, aprobar, rechazar y entrega del archivo; exporta `subidaAntesDeCsrf()` (multer antes de `csrf()`, con sesión y permiso `pagos.revisar` exigidos antes).
- `src/cobro-view.js` — `renderCobroDetalle` (página del cobro: datos para pagar, subida, comprobantes) y el texto para WhatsApp.
- `src/auth.js` — scrypt, permisos (`PERMISSIONS`), CSRF, login.
- `src/categories.js` — edad y categoría (funciones puras).
- `src/db.js` — esquema SQLite, `tx`, `insertRow`, `updateRow`, `nowLocal`.
- `src/services/` — `students.js`, `tutores.js`, `billing.js`, `payments.js`, `settings.js`, `registro.js`, `comprobantes.js` (subir, listar, aprobar, rechazar, entregar archivo; archivos en `data/comprobantes/AAAA-MM/`).
- `src/providers/qr.js` — MockQrProvider y BisaQrProvider (pendiente).
- `views/` — EJS; `partials/campo.ejs` es el campo de formulario reutilizable.
- `scripts/manage.js` — init, crear-usuario, cambiar-password, cobros.
- `test/` — pruebas con `node:test`; el glob en `package.json` es `test/*.test.js`.

## Convenciones y trampas conocidas
- `createStudent` abre su propia transacción: no llamarlo dentro de `tx()` (SQLite no admite transacciones anidadas).
- `node:sqlite` no acepta booleanos ni `undefined`: `insertRow`/`updateRow` los normalizan; en SQL directo, pasar 0/1 y `null`.
- En EJS, los campos con prefijo `t_` son del tutor en formularios de alta.
- Nunca enviar nombres de estudiantes ni datos personales a servicios externos (QR, etc.).
- Los errores de negocio usan `AppError` (con `status`) y `ValidationError` (con `errors` por campo).
- Node 22 no acepta un directorio en `--test`; usar patrón entre comillas.
- Con `modo_pago='comprobantes'` (el predeterminado) el QR y el aviso del banco están apagados (`POST /cobros/:id/qr` da 409 y `POST /api/pagos/notificacion` da 503, aunque exista `WEBHOOK_SECRET`). **Las bases que ya usaban QR real deben cambiar `modo_pago` a `qr` en Configuración tras desplegar.**
- `marcarPagado` (payments.js) rechaza solo los comprobantes pendientes del cobro y lanza 409 si el cobro ya no está pendiente; no anidar `tx()` al llamarlo.
- La subida de comprobantes es multipart: multer (en memoria) corre ANTES de `csrf()`, solo con sesión y permiso, y el archivo se escribe a disco únicamente después de que `csrf()` pasa.
- Respaldo: incluir `data/comprobantes/` junto con `data/lucky.db`.
