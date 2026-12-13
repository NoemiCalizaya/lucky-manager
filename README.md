# Lucky Manager

Sistema de gestión para Lucky Academia de Inglés. Implementa la propuesta de sistema (diciembre 2026):

- **Fase 1 (base):** acceso por roles, registro de estudiantes con categoría ODI calculada por edad, tutores, listados por categoría con búsqueda y exportación a Excel, configuración de categorías, auditoría.
- **Fase 2 (cobros):** cobro mensual por estudiante con referencia única, QR de pago, registro automático del pago al recibir el aviso del banco (sin duplicados), pagos en efectivo, morosos y reportes.
- **Fase 3 (no incluida):** notificaciones, grupos y asistencia, portal de padres.

## Desarrollo con un equipo de agentes

El proyecto se desarrolla con cuatro agentes de [Claude Code](https://claude.com/claude-code), definidos en [`.claude/agents/`](.claude/agents/). Cada uno tiene su propio encargo, sus herramientas y su modelo:

| Agente | Qué hace | Modelo | Qué puede escribir |
|---|---|---|---|
| [`orchestrator`](.claude/agents/orchestrator.md) | Planifica, reparte el trabajo y comprueba el resultado | Opus | Nada: solo lee y delega |
| [`implementer`](.claude/agents/implementer.md) | Hace el cambio pedido y revisa las pantallas en el navegador con Playwright MCP | Sonnet | Código y documentación |
| [`tester`](.claude/agents/tester.md) | Escribe y ejecuta pruebas; si encuentra un fallo, lo explica en vez de arreglarlo | Haiku | Solo `test/` |
| [`reviewer`](.claude/agents/reviewer.md) | Revisa el cambio sin conocer el razonamiento de quien lo hizo | Sonnet | Nada: solo lee |

Así avanza una funcionalidad:

```mermaid
flowchart LR
  S[Spec] --> I[implementer] --> T[tester] --> R[reviewer]
  R -- hallazgos graves --> I
  R -- listo --> P[La persona aprueba:<br>commit y Pull Request] --> C[CI: npm test]
```

Controles:

- **Aprobación humana:** los agentes tienen la orden de no hacer commit ni push. En la configuración, `git push` pide confirmación y el push forzado está bloqueado.
- **Pruebas separadas del código:** un hook ([`tests-only.js`](.claude/hooks/tests-only.js)) bloquea al `tester` si intenta editar o crear archivos fuera de `test/`.
- **Traspaso entre sesiones:** al llegar al 80 % del contexto, otro hook ([`ctx-guard.js`](scripts/ctx-guard.js)) crea un borrador en `docs/handoffs/` para que la siguiente sesión continúe.
- **Specs primero:** las reglas y los criterios de aceptación de cada funcionalidad se escriben en [`docs/specs/`](docs/specs/) antes del código.
- **Datos protegidos:** la lectura de `.env` está bloqueada en la configuración, y las pruebas usan datos inventados.

Para usar el equipo:

```bash
claude --agent orchestrator
```

La guía completa, con ramas y worktrees, está en [docs/git-flow.md](docs/git-flow.md).

## Requisitos

- Node.js 22.13 o superior (usa el módulo `node:sqlite` integrado; no requiere compilar nada).

## Puesta en marcha

```bash
npm install
cp .env.example .env         # y ajuste SESSION_SECRET antes de usar
npm run manage -- init       # crea la base de datos y las categorías ODI
npm run manage -- crear-usuario admin admin "Nombre de la directora"
npm start                    # http://localhost:3000
```

Roles: `admin` (todo), `secretaria` (registro, tutores, cobros, reportes), `docente` (solo consulta de estudiantes sin datos de contacto ni médicos).

Generar los cobros de un mes (también disponible desde la pantalla Cobros):

```bash
npm run manage -- cobros 2027-01
```

Pruebas:

```bash
npm test
```

## Reglas implementadas

| Regla (propuesta) | Dónde |
|---|---|
| ODI 1 (4–7), ODI 2 (8–12), ODI 3 (13–16) | `categorias` (configurable en Configuración) |
| Fuera de rango se rechaza con mensaje claro | `services/students.js` |
| Fecha de referencia: día del registro o 1 de enero | Configuración → "Fecha de referencia" |
| Recalcular categorías al inicio de periodo; las correcciones manuales se respetan | Configuración → Recalcular |
| Corrección manual de categoría (solo admin) | Formulario del estudiante |
| Un padre con varios hijos; un estudiante con varios tutores | `estudiante_tutor` |
| Un solo responsable de pago por estudiante | `services/tutores.js` |
| No quitar el último tutor | `services/tutores.js` |
| Descuento o beca por estudiante (%) | Campo "Descuento" del estudiante |
| Consentimiento del tutor obligatorio al registrar | Formulario de registro |
| Alergias visibles solo para admin y secretaría | Ficha del estudiante |
| Pago asociado por referencia, no por nombre del pagador | `cobros.referencia` |
| Aviso del banco procesado una sola vez | `notificaciones_banco.evento_id` único |
| Monto distinto al cobro: no se aplica, queda para revisión | Pantalla "Revisión de pagos" |
| Login con bloqueo tras 5 intentos fallidos | `auth.js` |
| Contraseñas con scrypt; token CSRF en formularios | `auth.js` |
| Auditoría de altas, cambios, cobros y pagos | Pantalla Auditoría |

## Integración con Bisa QR: pendiente

El sistema tiene el punto de conexión listo (`src/providers/qr.js`), pero **la integración real con Bisa no está implementada**. Falta:

1. Ser cliente empresa de Bisa, contratar Bisa QR y obtener la API Key.
2. Recibir la documentación técnica: endpoints, formato de la solicitud, formato del QR, y cómo y con qué firma notifican el pago.
3. Un ambiente de pruebas del banco.

Mientras tanto, `QR_PROVIDER=mock` genera un QR de prueba que **no cobra dinero**. Para el aviso del banco, configure `WEBHOOK_SECRET` y apunte el banco a `POST /api/pagos/notificacion` con la cabecera `X-Webhook-Secret`. El cuerpo JSON esperado es:

```json
{ "evento_id": "id-unico-del-banco", "referencia": "LKY202701000042", "monto": 250,
  "banco_ref": "movimiento-del-banco", "pagador_nombre": "opcional", "pagador_cuenta": "opcional" }
```

Ajuste este formato cuando el banco entregue su especificación.

## Decisiones tomadas (validar con la academia)

- **Montos de ejemplo:** ODI 1 y 2 en Bs 250, ODI 3 en Bs 300. Cámbielos en Configuración.
- **Día de vencimiento:** día 10 de cada mes.
- **Edad de referencia por defecto:** el día del registro.
- **Docentes:** solo consulta, sin datos de tutores ni médicos.
- **Documentos duplicados:** se rechazan; el documento es opcional.
- **Exportación a Excel:** archivo CSV con separador `;` y BOM, que Excel abre directamente.

## Despliegue

- Ponga la aplicación detrás de HTTPS (por ejemplo, Nginx con Let's Encrypt). Con `NODE_ENV=production` las cookies de sesión son seguras.
- Guarde `data/lucky.db` en respaldos diarios fuera del servidor, y pruebe restauraciones.
- Las sesiones usan memoria: al reiniciar el servidor, los usuarios vuelven a ingresar. Para varias instancias, cambie el almacén de sesiones.
- Use un ambiente de pruebas separado (otra `LUCKY_DB`) antes de publicar cambios.

## Estructura

```
src/
  app.js            Express: middlewares, webhook del banco, manejo de errores
  routes.js         Rutas web y formularios
  auth.js           Contraseñas, roles y permisos, CSRF, login
  categories.js     Cálculo de edad y categoría (lógica pura)
  db.js             Esquema SQLite y utilidades de transacciones
  services/         Reglas de negocio: students, tutores, billing, payments, settings
  providers/qr.js   Proveedor de QR (mock; Bisa pendiente)
views/              Plantillas EJS
scripts/manage.js   Inicialización, usuarios y cobros desde consola
test/               Pruebas de reglas de negocio y de flujo HTTP
```
