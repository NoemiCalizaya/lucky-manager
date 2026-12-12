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
npm start                                                # http://localhost:3000
npm test                                                 # 31 pruebas, todas pasan
```
Variables en `.env.example`: PORT, LUCKY_DB, SESSION_SECRET, NODE_ENV, WEBHOOK_SECRET, QR_PROVIDER (mock|bisa), BISA_API_URL, BISA_API_KEY, PUBLIC_URL.

## Estado (última verificación)
- **2026-12-11 · Git flow y agentes:** el proyecto es ahora un repositorio git (ramas `main` y `develop`; trabajo en `feature/*`). Guía en [docs/git-flow.md](docs/git-flow.md), decisión T10. Equipo de agentes en `.claude/agents/` (`claude --agent orchestrator`); hook del tester en `.claude/hooks/tests-only.js`. CI en `.github/workflows/ci.yml`. **Remoto en GitHub (2026-12-12):** repositorio privado `NoemiCalizaya/lucky-manager`, con `main` y `develop` subidas y `develop` como rama por defecto. Faltan la protección de ramas (paso 4 de `docs/git-flow.md`) y comprobar que el CI corre. Los agentes no hacen commit ni push. Detalle y siguientes pasos: [docs/handoffs/2026-12-12-02-17-b80fe16f.md](docs/handoffs/2026-12-12-02-17-b80fe16f.md).
- `.env` creado para pruebas en red local: `PUBLIC_URL=http://<IP-local-del-PC>:3000` (IP Wi-Fi del PC de la dueña; cambia si cambia la red), `SESSION_SECRET` aleatorio, `WEBHOOK_SECRET` vacío (aviso del banco deshabilitado), `QR_PROVIDER=mock`. No subir `.env` al repositorio.
- El servidor debe reiniciarse (`npm start`) para cargar `.env`. Probar siempre desde `http://<IP-local-del-PC>:3000`, no desde `localhost`, porque los QR de registro usan `PUBLIC_URL`.
- Base de datos `data/lucky.db` con datos de prueba: estudiante «Prueba» (ODI 1) con cobro pendiente de Bs 250, referencia `LKY202612000001`. Hay al menos un usuario administrador (la sesión está iniciada en la pantalla de cobros).
- Último borrador de handoff de sesión (contexto al 80 %): [docs/handoffs/2026-12-10-03-32-5e020dc6.md](docs/handoffs/2026-12-10-03-32-5e020dc6.md). Contiene pendientes de specs, QA y decisiones de costos y despliegue.
- Handoff de la sesión de materiales de inglés (contexto al 81 %, trabajo fuera del repositorio): [docs/handoffs/2026-12-10-17-25-b69acbb9.md](docs/handoffs/2026-12-10-17-25-b69acbb9.md). Pendiente: confirmar 20 o 30 preguntas y probar los PDF en Acrobat o Edge.
- Pendiente de probar: flujo completo del QR de registro desde el teléfono (`/registro/<token>` → solicitud pendiente → aprobación) y pagos (efectivo y aviso del banco con `WEBHOOK_SECRET`).
- 31 pruebas en verde (`test/core.test.js`, `test/http.test.js`, `test/registro.test.js`).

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
- `src/app.js` — Express, middlewares, webhook del banco, manejo de errores. Orden: session → webhook → loadUser → csrf → publicRouter → buildRouter.
- `src/routes.js` — rutas internas con login; monta `staffRouter()` después de `requireLogin`.
- `src/registro-routes.js` — rutas públicas de registro y rutas internas de enlaces/solicitudes.
- `src/auth.js` — scrypt, permisos (`PERMISSIONS`), CSRF, login.
- `src/categories.js` — edad y categoría (funciones puras).
- `src/db.js` — esquema SQLite, `tx`, `insertRow`, `updateRow`, `nowLocal`.
- `src/services/` — `students.js`, `tutores.js`, `billing.js`, `payments.js`, `settings.js`, `registro.js`.
- `src/providers/qr.js` — MockQrProvider y BisaQrProvider (pendiente).
- `views/` — EJS; `partials/campo.ejs` es el campo de formulario reutilizable.
- `scripts/manage.js` — init, crear-usuario, cobros.
- `test/` — pruebas con `node:test`; el glob en `package.json` es `test/*.test.js`.

## Convenciones y trampas conocidas
- `createStudent` abre su propia transacción: no llamarlo dentro de `tx()` (SQLite no admite transacciones anidadas).
- `node:sqlite` no acepta booleanos ni `undefined`: `insertRow`/`updateRow` los normalizan; en SQL directo, pasar 0/1 y `null`.
- En EJS, los campos con prefijo `t_` son del tutor en formularios de alta.
- Nunca enviar nombres de estudiantes ni datos personales a servicios externos (QR, etc.).
- Los errores de negocio usan `AppError` (con `status`) y `ValidationError` (con `errors` por campo).
- Node 22 no acepta un directorio en `--test`; usar patrón entre comillas.
