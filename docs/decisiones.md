# Decisiones del proyecto · Lucky Manager

Para: desarrolladores que retoman el proyecto y para el lead, que aprueba las decisiones de negocio.

Cada decisión tiene motivo y si es revisable. Las marcadas **(negocio)** necesitan aprobación de la academia antes de cambiarse. Las demás son técnicas y pueden cambiar con un acuerdo del equipo.

Si cambia una decisión, no la borres: márcala como reemplazada y agrega la nueva con su fecha.

---

## Técnicas

### T1 · SQLite con `node:sqlite` integrado
- **Decisión:** la base de datos es SQLite usando el módulo que trae Node 22, sin paquetes que compilar.
- **Motivo:** instalación simple en la computadora de la academia; un solo archivo fácil de respaldar (`data/lucky.db`).
- **Revisable:** sí, si el número de usuarios crece o se necesita acceso concurrente desde varios servidores.
- **Consecuencias:** `node:sqlite` no acepta booleanos ni `undefined`; `insertRow` y `updateRow` los normalizan. No se pueden anidar transacciones: `createStudent` abre la suya, así que no se llama dentro de `tx()`.

### T2 · Express 5 con EJS, sin frontend separado
- **Decisión:** las páginas se renderizan en el servidor con EJS. No hay Vite, React ni SPA.
- **Motivo:** menos piezas que mantener y suficiente para formularios y listados.
- **Revisable:** sí, si se necesita una app móvil o interactividad compleja.

### T3 · EJS fijado en 3.1.10
- **Decisión:** la versión de EJS está fijada en 3.1.10.
- **Motivo:** al instalar, npm trajo la 7.0.2 por error y rompía las plantillas.
- **Revisable:** solo si se prueba la versión nueva en todas las pantallas.

### T4 · Sesiones en memoria y límite de intentos en memoria
- **Decisión:** las sesiones y el límite de envíos por IP viven en memoria del proceso.
- **Motivo:** simplicidad para la primera versión.
- **Consecuencia:** al reiniciar el servidor se cierran las sesiones y se reinicia el contador. En producción detrás de un proxy hay que configurar `trust proxy` para que el límite use la IP real.
- **Revisable:** sí, antes de desplegar en producción.

### T5 · Proveedor de QR intercambiable
- **Decisión:** toda la comunicación con el banco vive en `src/providers/qr.js`. Hoy existe `MockQrProvider` (no cobra) y `BisaQrProvider`, que falla a propósito hasta tener la documentación técnica.
- **Motivo:** el banco aún no entregó la documentación; así el resto del sistema se puede probar sin ella.
- **Revisable:** no aplica; es la forma de integrar cuando llegue la documentación.

### T6 · Nunca enviar datos personales a servicios externos
- **Decisión:** al proveedor de QR solo se envían referencia y monto. El nombre del estudiante no sale del sistema.
- **Motivo:** protección de datos de menores.
- **Revisable:** no. Cualquier integración nueva debe respetar esta regla.

### T7 · El aviso del banco se identifica por referencia, no por nombre
- **Decisión:** un pago se vincula con su cobro por la referencia única (`LKY` + AAAAMM + id). El nombre y la cuenta del pagador se guardan solo como dato adicional.
- **Motivo:** el nombre puede no coincidir con el del estudiante (un abuelo, otro familiar).
- **Revisable:** sí, si el banco solo permite identificar el pago por nombre.

### T8 · Idempotencia de avisos del banco
- **Decisión:** el mismo `evento_id` no se aplica dos veces, y el mismo `banco_ref` ya aplicado se marca como duplicado.
- **Motivo:** los bancos reenvían avisos cuando no reciben respuesta.
- **Revisable:** no.

### T9 · Conservar errores de pago para revisión humana
- **Decisión:** los avisos con monto distinto, referencia desconocida o cobro ya pagado se guardan y aparecen en `/pagos/revision`; no se aplican ni se descartan.
- **Motivo:** la secretaría decide qué hacer con ellos.
- **Revisable:** sí, si la secretaría prefiere otra forma de resolverlos.

### T10 · Git flow y equipo de agentes (2026-12-11)
- **Decisión:** el proyecto pasa a ser un repositorio git con ramas `main`, `develop`, `feature/*`, `release/*` y `hotfix/*`, y se sube a un repositorio privado de GitHub. El trabajo con IA usa cuatro agentes (`orchestrator`, `implementer`, `tester`, `reviewer`) adaptados de la carpeta «Agents» del taller. Detalle en [git-flow.md](git-flow.md).
- **Motivo:** ordenar el trabajo por funcionalidad, poder revisar antes de integrar y repartir tareas entre agentes sin que se pisen.
- **Cambios respecto al taller:** el hook del tester está escrito en Node (no hay Python en esta máquina); `git push` pide confirmación en vez de estar prohibido, porque ahora sí se sube a GitHub; los agentes no hacen commit ni push.
- **Reemplaza:** la regla anterior «no es repositorio git».
- **Revisable:** sí.

---

## Negocio

### N1 · La edad determina la categoría (negocio)
- **Decisión:** ODI 1 (4–7 años), ODI 2 (8–12), ODI 3 (13–16). Se calcula con la edad a la fecha de registro.
- **Motivo:** propuesta del sistema (dic 2026).
- **Revisable:** sí, con la academia. Los rangos actuales son los de la propuesta.

### N2 · Solo admin y secretaría corrigen la categoría (negocio)
- **Decisión:** el público nunca elige categoría. Solo admin o secretaría la corrigen a mano, y al hacerlo queda marcada como manual (`categoria_manual`) para que el recálculo no la cambie.
- **Motivo:** evitar que un padre se inscriba en una categoría distinta a la de su hijo.
- **Revisable:** sí, si la academia quiere que la secretaría no pueda corregir.

### N3 · Montos y día de vencimiento (negocio, pendiente de confirmar)
- **Decisión de ejemplo:** ODI 1 y 2 = Bs 250; ODI 3 = Bs 300. Vencimiento el día 10 de cada mes.
- **Estado:** los montos son ejemplos y deben confirmarse con la academia antes de usar cobros reales.
- **Revisable:** sí, en la configuración de categorías.

### N4 · Un solo responsable de pago por estudiante (negocio)
- **Decisión:** puede haber varios tutores, pero solo uno es responsable de pago, y no se puede quitar el último tutor.
- **Motivo:** a quién se le cobra y a quién se le avisa de morosidad debe ser claro.
- **Revisable:** sí.

### N5 · Visibilidad de datos por rol (negocio)
- **Decisión:**
  - **Docente:** solo consulta de estudiantes; no ve tutores, alergias ni contacto de emergencia.
  - **Secretaría y admin:** ven alergias y contacto de emergencia.
- **Motivo:** los datos médicos son sensibles y no son necesarios para dar clase.
- **Revisable:** sí, con la academia.

### N6 · Registro por QR con aprobación obligatoria (negocio)
- **Decisión:** un formulario público solo crea una solicitud pendiente. No crea estudiante ni cobro hasta que la secretaría la aprueba.
- **Motivo:** cualquiera con el QR podría enviar datos falsos; la revisión humana evita inscripciones erróneas.
- **Revisable:** sí, si la academia prefiere aprobación automática para ciertos casos.

### N7 · Consentimiento del estudiante (negocio, revisión legal pendiente)
- **Decisión:** el consentimiento se registra con la fecha de aprobación de la solicitud. La fecha original queda guardada en la solicitud.
- **Motivo:** la fecha en que la academia aceptó el registro es la que cuenta.
- **Estado:** el texto del consentimiento para datos de menores **debe ser revisado por un asesor legal** antes de usarse con familias reales.

### N8 · Los rechazos no se borran (negocio)
- **Decisión:** una solicitud rechazada conserva su motivo y queda en el historial.
- **Motivo:** trazabilidad y posibilidad de revisar un caso después.
- **Revisable:** no sin acuerdo con la academia.

### N9 · Auditoría de acciones
- **Decisión:** las acciones importantes (cambios de estudiantes, pagos, aprobaciones, configuración) se registran con usuario y fecha.
- **Motivo:** saber quién hizo qué cuando hay un problema con un pago o un dato.
- **Revisable:** no.

---

## Pendientes de decisión

| Tema | Quién decide | Nota |
|---|---|---|
| Montos reales por categoría | Lead / academia | Ver N3 |
| Texto legal del consentimiento | Asesor legal | Ver N7 |
| Integración con Bisa QR | Equipo técnico + banco | Falta documentación y API Key (ver T5) |
| Despliegue con HTTPS y `trust proxy` | Equipo técnico | Ver T4 |
| Respaldos de `data/lucky.db` | Dueña / equipo técnico | Hoy no hay respaldo automático |
| Vigencia por defecto de los enlaces de registro (hoy 30 días) | Lead | Spec [registro-qr.md](specs/registro-qr.md), pregunta 1 |
| Mensaje de la página de «gracias» (¿cuándo contactan a la familia?) | Lead | Spec registro-qr, pregunta 2 |
| Límite de 5 envíos por IP: ¿alcanza si varias familias usan el mismo Wi-Fi? | Lead / equipo técnico | Spec registro-qr, pregunta 3; puede bloquear a familias en la misma red |
| Cómo anular un cobro (p. ej. estudiante que se retira a mitad de mes) | Lead | Spec [cobros.md](specs/cobros.md), pregunta 1; hoy no hay pantalla |
| Qué pasa con un cobro pendiente si el estudiante pasa a inactivo | Lead | Spec cobros, pregunta 2; hoy el cobro sigue pendiente |
| ¿Se aceptan pagos parciales? | Lead | Spec cobros, pregunta 3; hoy solo pago completo |
| ¿La secretaría puede registrar efectivo con monto distinto al del cobro? | Lead | Spec cobros, pregunta 4; hoy no |
| Días de gracia antes de marcar moroso (hoy: desde el día siguiente al vencimiento) | Lead | Spec cobros, pregunta 5 |
| Hosting: Render o Railway (recomendados) frente a VPS | Lead / dueña | Sin administrar servidor; VPS solo con soporte técnico |
| Dominio .com registrado a nombre de la academia, con renovación automática | Lead | Costo aprox. $11 a $20 al año; .bo unos $95 a $122 al año |
| Enlaces de registro en publicidad: dominio público HTTPS, un enlace por campaña, CAPTCHA | Equipo técnico | Requisito antes de publicar en redes; ver conversación de la sesión |
| Comprobantes: almacenamiento privado, con enlaces temporales para verlos | Equipo técnico | Datos sensibles; pendiente de spec |
| Avisos al admin por Gmail sin datos personales de estudiantes | Equipo técnico | Pendiente de spec; gratis con cuenta Gmail (500 destinatarios al día) |
| Alcance inicial sin Bisa QR (desplegar primero registro y pagos en efectivo) | Lead / dueña | Ver estimación de horas y cobro en la sesión |
| Tarifa de desarrollo y mantenimiento | Dueña | Estimación: 36 a 55 horas sin Bisa; 51 a 85 con Bisa |
| ¿El repositorio de GitHub es de la dueña o de la academia (organización)? | Dueña / Lead | Ver T10 y [git-flow.md](git-flow.md); define quién es propietario de `main` |
| ¿Quién aprueba los Pull Requests si trabaja una sola persona? | Dueña | Propuesta: la dueña, con el CI y el agente `reviewer` como apoyo |

## Materiales de inglés (fuera del sistema, sesión 2026-12-10)

Estos materiales son para las clases de inglés y no forman parte de la app; no tienen spec ni casos QA en este repositorio. Los archivos están en `C:\Users\noemi\OneDrive\Desktop\english`.

| Decisión | Motivo | Estado |
|---|---|---|
| Evaluaciones en PDF con formularios rellenables (casillas, campos de texto y listas), generadas con `pdf-lib` desde un script temporal, no desde el repositorio | Permiten contestar en pantalla sin herramientas extra | Tomada |
| Evaluación de 30 preguntas (10 objetos de la clase, 10 números 1 a 100, 10 familia); tipos escoger, llenar y matchear | Pedido de la dueña; el texto decía "20 preguntas" pero el desglose suma 30 | **Pendiente de confirmar: 20 o 30** |
| Versión anterior de 10 preguntas conservada junto a la nueva | No borrar material ya entregado | Tomada |
| Bingo de números del 1 al 10: 6 cartones 3×3 con palabras, hoja de quien canta con casillas | Pedido de la dueña ("de 1 al 10") | Tomada |
| Bingo de 1 a 100 no generado | Se cambió al rango 1–10 | Pendiente si la dueña lo quiere |
| Respuestas solo en el chat, no dentro del PDF | La niña no debe ver la clave | Tomada |
| Revisión visual hecha con renderizador, no en Adobe Acrobat ni Edge | No hay visor instalado en el equipo | **Pendiente: probar los formularios en Acrobat o Edge antes de usarlos en clase** |

## Historial de cambios

| Fecha | Cambio | Quién |
|---|---|---|
| dic 2026 | Documento creado a partir de `HANDOFF.md` | Equipo |
| dic 2026 | Agregados pendientes de costos, hosting, dominio, comprobantes, avisos y alcance inicial | Equipo |

## Historial de cambios

| Fecha | Cambio | Quién |
|---|---|---|
| dic 2026 | Documento creado a partir de `HANDOFF.md` | Equipo |
