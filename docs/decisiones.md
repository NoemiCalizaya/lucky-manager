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

### T12 · Hook de git para `npm install` automático (2026-12-12)
- **Decisión:** `core.hooksPath` apunta a `scripts/githooks/`. Los hooks `post-checkout` y `post-merge` corren `npm install` solos cuando `package.json` o `package-lock.json` cambiaron al cambiar de rama o al hacer `git pull`/merge. `npm install` configura el `hooksPath` solo (script `prepare`), así que no hay paso manual al clonar el repositorio o crear un worktree nuevo.
- **Motivo:** al bajar la funcionalidad de comprobantes (que agregó `multer`), el servidor falló con `Cannot find module 'multer'` porque faltaba correr `npm install` después del `pull`. El hook evita que se repita.
- **Consecuencias:** `scripts/githooks/post-checkout` y `post-merge` deben conservar fin de línea LF (forzado en `.gitattributes`); si no, el `#!/bin/sh` se rompe. Si `npm install` falla dentro del hook, se avisa en la consola pero no bloquea el checkout o el pull.
- **Revisable:** sí.

### T10 · Git flow y equipo de agentes (2026-12-11)
- **Decisión:** el proyecto pasa a ser un repositorio git con ramas `main`, `develop`, `feature/*`, `release/*` y `hotfix/*`, y se sube a un repositorio privado de GitHub. El trabajo con IA usa cuatro agentes (`orchestrator`, `implementer`, `tester`, `reviewer`) adaptados de la carpeta «Agents» del taller. Detalle en [git-flow.md](git-flow.md).
- **Motivo:** ordenar el trabajo por funcionalidad, poder revisar antes de integrar y repartir tareas entre agentes sin que se pisen.
- **Cambios respecto al taller:** el hook del tester está escrito en Node (no hay Python en esta máquina); `git push` pide confirmación en vez de estar prohibido, porque ahora sí se sube a GitHub; los agentes no hacen commit ni push.
- **Reemplaza:** la regla anterior «no es repositorio git».
- **Revisable:** sí.

### T11 · Comprobantes de pago: almacenamiento y recepción de archivos (técnica, 2026-12-11)
- **Decisión:**
  - Los archivos se guardan en disco en `data/comprobantes/AAAA-MM/`, **fuera de `public/`**, con nombre aleatorio (el nombre original solo se guarda como texto) y permisos `0700` en la carpeta y `0600` en cada archivo. Se entregan solo por `GET /comprobantes/:id/archivo`, con sesión y permiso `pagos.revisar`, con `nosniff` y `no-store`. La carpeta se puede cambiar con `COMPROBANTES_DIR`.
  - Dependencia nueva: `multer` 2.5.0, con almacenamiento en memoria y límites: 5 MB, un archivo, pocos campos de texto y sin nombres de campo anidados. El tipo real se valida por la firma (JPG, PNG, PDF), no por la extensión.
  - La subida es multipart y el token CSRF viaja en el cuerpo, así que multer se ejecuta **antes de `csrf()` solo en `POST /cobros/:id/comprobantes`**, y solo después de comprobar sesión (si no, redirige al login) y permiso. Multer trabaja en memoria y el archivo se escribe a disco solo después de que `csrf()` pasa. La verificación del token sigue siendo la de siempre.
  - El número de operación se guarda tal como lo escribió quien revisa y en una **forma canónica** (`nro_operacion_canon`: minúsculas, solo letras y dígitos, sin ceros a la izquierda). El duplicado entre comprobantes aprobados se detecta por la canónica, con índice único parcial.
  - `marcarPagado` rechaza automáticamente los comprobantes pendientes del cobro (motivo «El cobro ya fue pagado», sin revisor) sea cual sea la vía de pago, y lanza 409 si el cobro ya no estaba pendiente. Tope de 10 comprobantes pendientes por cobro.
  - `modo_pago` (`comprobantes` por defecto | `qr`) apaga o enciende «Generar QR» y el aviso del banco. **Las bases que ya usaban QR real deben cambiarlo a `qr` en Configuración tras desplegar**, porque el valor predeterminado nuevo se inserta al arrancar.
- **Motivo:** los comprobantes son datos sensibles (nombre, cuenta, documento); deben ser privados, auditados y no salir del servidor (T6).
- **Revisable:** sí. Detalle en [specs/comprobantes.md](specs/comprobantes.md).

---

### T13 · El `implementer` hace la UI y la comprueba en el navegador (2026-12-12)
- **Decisión:** `implementer` tiene reglas de UI en su definición y las herramientas del navegador de Playwright para ver sus pantallas, con una base temporal y datos inventados. No se crea un agente aparte para la UI. Para lo visual sigue las maquetas de `docs/diseno/ui-nueva/`; las maquetas no autorizan por sí solas funciones ni datos nuevos.
- **Motivo:** podía editar `views/` y `public/`, pero no veía el resultado ni tenía reglas de estilo, móvil o accesibilidad.
- **Consecuencias:** cada PC necesita el servidor MCP `playwright` configurado; no viene en el repositorio. Las capturas quedan en `.playwright-mcp/` (ignorada por git). `reviewer` sigue sin revisar aspectos visuales.
- **Revisable:** sí.

### T14 · UI nueva por fases, sin tocar `src/` (2026-12-12)
- **Decisión:** el diseño de `docs/diseno/ui-nueva/` se aplica solo en `views/` y `public/styles.css`, por fases. El menú móvil usa el atributo `popover` y los datos médicos usan `<details>`, sin JavaScript nuevo. Cada vista indica su sección al menú (`seccion`). Lo omitido está en [specs/ui-nueva.md](specs/ui-nueva.md).
- **Motivo:** poder revisar el aspecto antes de seguir y no cambiar comportamiento con un rediseño.
- **Consecuencias:** la fase 2 aplica el diseño a las demás vistas; todas las pantallas con sesión marcan su sección en el menú.
- **Revisable:** sí.

### T15 · Commits y Pull Requests en inglés (2026-12-13)
- **Decisión:** los mensajes de commit (`type: summary`) y el título y la descripción de los Pull Requests se escriben en inglés. La UI, la conversación y la documentación siguen en español. La plantilla de PR queda en inglés.
- **Motivo:** pedido de la dueña.
- **Consecuencias:** el historial anterior queda en español; no se reescribe.
- **Revisable:** sí.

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
- **Redondeo del descuento:** el monto del cobro con descuento se redondea «mitad hacia arriba» a Bs enteros (ejemplo: 250 con 33 % de descuento = 168; 167,5 sube a 168). Una prueba automática lo fija.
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

### N10 · Pagos con comprobante en lugar de la API QR del banco (negocio, 2026-12-11)
- **Decisión:** el cobro mensual se paga fuera del sistema (transferencia o QR bancario) y se confirma con un **comprobante** que una persona revisa y aprueba. Ya no se espera la integración con Bisa QR para empezar a cobrar. Detalle en [specs/comprobantes.md](specs/comprobantes.md).
- **Motivo:** el banco no entregó la documentación ni la API Key; así la academia puede cobrar sin depender de él.
- **Consecuencias:** aprobar es siempre humano y un comprobante puede ser falso; la verificación contra la app del banco es un paso de la secretaría. Los archivos son datos sensibles: privados, sin servicios externos (T6).
- **No reemplaza T5:** el proveedor de QR y el aviso del banco se conservan desactivados, por si se integra Bisa más adelante.
- **Decisiones tomadas (2026-12-11, la dueña aceptó las recomendaciones):**
  - Fase 1: solo secretaría y admin suben comprobantes. La fase 2 (enlace por cobro para la familia) queda como dirección, sin implementar.
  - Se conserva el QR y el aviso del banco, desactivados por el interruptor `modo_pago` (predeterminado `comprobantes`).
  - Sin pagos parciales: el monto anotado debe igualar el del cobro.
  - Verificación: la secretaría contrasta el número de operación con la app o el extracto del banco antes de aprobar. Es un procedimiento, no una función del sistema.
  - Archivos de hasta 5 MB, en JPG, PNG o PDF.
  - Corregir una aprobación por error se resuelve junto con la anulación de cobros; no entra en esta entrega.
  - Conservación: 5 años, a confirmar con contabilidad. Sin borrado automático por ahora.
  - Los respaldos deben incluir `data/comprobantes/` junto con `data/lucky.db`.
- **Sigue abierto:** banco y cuenta o QR estático de la academia (se guardan en la configuración, no en el código). No bloquea la implementación.
- **Estado:** spec con decisiones tomadas; sin código todavía.
- **Revisable:** sí.

---

## Pendientes de decisión

| Tema | Quién decide | Nota |
|---|---|---|
| Montos reales por categoría | Lead / academia | Ver N3 |
| Texto legal del consentimiento | Asesor legal | Ver N7 |
| Integración con Bisa QR | Equipo técnico + banco | Falta documentación y API Key (ver T5) |
| Despliegue con HTTPS y `trust proxy` | Equipo técnico | Ver T4 |
| Respaldos de `data/lucky.db` y `data/comprobantes/` | Dueña / equipo técnico | Hoy no hay respaldo automático; con comprobantes el respaldo debe incluir ambos (N10) |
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
| Comprobantes: almacenamiento privado, con enlaces temporales para verlos | Equipo técnico | Datos sensibles. Spec [comprobantes.md](specs/comprobantes.md): propone entrega solo con login y permiso, sin enlaces temporales en la fase 1 |
| Comprobantes: escribir y enseñar a la secretaría el procedimiento de verificación con la app o el extracto del banco (decidido en N10) | Dueña / secretaría | Spec comprobantes, pregunta 4; falta redactar el procedimiento |
| Comprobantes: cómo corregir uno aprobado por error | Lead | Decidido: se resuelve junto con la anulación de cobros (ver arriba); spec comprobantes, pregunta 6 |
| Comprobantes: confirmar con contabilidad los 5 años de conservación | Dueña / contabilidad | Decidido 5 años a confirmar; spec comprobantes, pregunta 7 |
| Comprobantes: banco y cuenta (o QR estático) de la academia para recibir pagos | Dueña | **Abierta.** Spec comprobantes, pregunta 8; va en la configuración (`datos_pago`), no en el código; no bloquea la implementación |
| GitHub: el repositorio es **público** (el HANDOFF decía privado). ¿Se pasa a privado? | Dueña | Confirmado el 2026-12-12: la API de GitHub sin sesión responde 200 |
| CI: subir las versiones de las acciones de `.github/workflows/ci.yml` (aviso de Node 20 obsoleto) | Equipo técnico | Advertencia en la ejecución del PR #3; no bloquea |
| Estrategia de merge de los PR hacia `develop` (merge commit, como hasta ahora, o squash) | Dueña | Se usó merge commit en el PR #1; para comprobantes se sugiere lo mismo |
| Avisos al admin por Gmail sin datos personales de estudiantes | Equipo técnico | Pendiente de spec; gratis con cuenta Gmail (500 destinatarios al día) |
| Alcance inicial sin Bisa QR (desplegar primero registro y pagos en efectivo) | Lead / dueña | Ver estimación de horas y cobro en la sesión |
| Tarifa de desarrollo y mantenimiento | Dueña | Estimación: 36 a 55 horas sin Bisa; 51 a 85 con Bisa |
| ¿El repositorio de GitHub es de la dueña o de la academia (organización)? | Dueña / Lead | Ver T10 y [git-flow.md](git-flow.md); define quién es propietario de `main` |
| ¿Quién aprueba los Pull Requests si trabaja una sola persona? | Dueña | Propuesta: la dueña, con el CI y el agente `reviewer` como apoyo |
| UI nueva: añadir los archivos de la fuente Figtree a `public/` | Dueña | El diseño la carga desde Google Fonts; la regla de `implementer` es servirla desde la app. Mientras no estén, se usa Segoe UI o la del sistema |
| UI nueva: datos y funciones que aparecen en las maquetas y la app no tiene (p. ej. pago del mes y tutor en el listado de estudiantes, vista rápida lateral) | Dueña | No se añaden por el diseño; hay que pedirlos uno a uno, con su spec |
| **El docente ve nombre y celular del tutor en el listado de estudiantes**, contra «docente sin tutores» | Dueña | Fallo anterior al rediseño; prueba marcada `todo` en `test/ui.test.js`. Spec [ui-nueva.md](specs/ui-nueva.md), pregunta 4 |
| UI nueva: ¿las alergias quedan ocultas hasta pulsar «Mostrar datos», como en el diseño? | Dueña | En una urgencia es un paso más. Spec [ui-nueva.md](specs/ui-nueva.md), pregunta 2 |
| **¿La secretaría puede corregir la categoría?** El código dice que no (solo admin); N2 y el HANDOFF dicen que sí | Dueña | Visto al probar la fase 2 de la UI. No se cambió nada |
| UI nueva: en Cobros se añadió la cifra «Total del mes» (suma de cobrado y por cobrar), como en el diseño. ¿Se deja? | Dueña | Es un número que antes no se mostraba; no usa datos nuevos |
| Reportes: la columna «Edades» muestra el código de categoría en vez del rango | Dueña / equipo técnico | Fallo anterior al rediseño |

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
| 2026-12-11 | Agregada N10 (pagos con comprobante) y las preguntas abiertas de la spec de comprobantes | Equipo |
| 2026-12-11 | N10: la dueña aceptó las recomendaciones de las preguntas 1 a 7 y 9; la 8 (cuenta bancaria) sigue abierta | Equipo |

## Historial de cambios

| Fecha | Cambio | Quién |
|---|---|---|
| dic 2026 | Documento creado a partir de `HANDOFF.md` | Equipo |
