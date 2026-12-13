# Spec · Pagos con comprobante

Para: desarrolladores que van a implementar la funcionalidad y QA que la valida; la dueña y el lead que responden las preguntas abiertas.
Estado: **fase 1 implementada (2026-12-11); pruebas automáticas en `test/comprobantes-*.test.js`.** Rama `feature/comprobantes`, pendiente de commit y PR. Queda abierta solo la pregunta 8 (cuenta bancaria); no bloquea (ver sección 8). La fase 2 (subida por la familia) no se implementó.
Relacionada con: [cobros.md](cobros.md) (cobros, referencia y pago en efectivo), decisiones T5, T6, T7 y N10 en [decisiones.md](../decisiones.md).
Fuente del código actual: `src/services/payments.js` (`marcarPagado`), `src/services/billing.js`, `src/providers/qr.js`, `src/routes.js` (rutas de cobros), `src/db.js`.

## 1. Objetivo

Cobrar sin depender de la API de Bisa QR. La familia paga por su cuenta (transferencia o QR bancario) y entrega el **comprobante** (foto o PDF). La secretaría lo revisa y, si es correcto, el cobro pasa a pagado. Todo queda guardado de forma privada y auditado.

## 2. Qué cambia respecto a hoy

| Hoy (ver cobros.md) | Con comprobantes |
|---|---|
| El QR lo genera el proveedor (hoy de prueba) y el banco avisa solo | El pago ocurre fuera del sistema; la familia entrega el comprobante |
| El cobro pasa a `pagado` por el aviso del banco, sin intervención humana | Pasa a `pagado` solo cuando una persona aprueba el comprobante |
| Métodos de pago: `efectivo`, `qr` | Se agrega `comprobante` |
| Referencia `LKY…` vincula el aviso con el cobro | La referencia sigue siendo la clave; la familia la escribe en la glosa de la transferencia |

El pago en efectivo no cambia. El código de QR y del aviso del banco **no se borra**: queda desactivado (regla 24) por si más adelante llega la documentación de Bisa (T5).

## 3. Actores

| Actor | Qué hace | Permiso |
|---|---|---|
| Secretaría | Sube comprobantes que recibe (WhatsApp, en mano), los revisa, aprueba o rechaza | `pagos.revisar` |
| Admin | Lo mismo que secretaría | `pagos.revisar` |
| Padre, madre o tutor | (fase 2, fuera de esta entrega) Sube el comprobante desde un enlace, sin login | Público con token (pregunta 1) |
| Docente | Sin acceso | — |

## 4. Conceptos

- **Comprobante:** un archivo (foto o PDF) que prueba un pago, ligado a **un cobro**, con los datos que se anotan al revisarlo. Estados: `pendiente` (por revisar), `aprobado`, `rechazado`.
- **Un comprobante no es un pago.** Subirlo no cambia el cobro. Solo aprobarlo lo marca como pagado.
- **Número de operación:** el número de transacción que muestra el comprobante. Cumple el papel que hoy tiene `banco_ref` en los avisos del banco.
- **Huella del archivo:** SHA-256 del contenido, para detectar el mismo archivo subido dos veces.
- **Archivo privado:** se guarda fuera de `public/`, con nombre aleatorio, y solo se entrega a usuarios con permiso.

### Datos que se guardan por comprobante

| Dato | Detalle |
|---|---|
| Cobro | Obligatorio; el cobro debe existir |
| Archivo | Nombre aleatorio en disco; el nombre original solo se guarda como texto para mostrar |
| Tipo y tamaño | Tipo real detectado, tamaño en bytes |
| Huella SHA-256 | Calculada al subir |
| Origen | `secretaria` o `tutor` |
| Quién y cuándo subió | Usuario (o vacío si fue un tutor) y fecha |
| Monto, fecha de pago y número de operación | Los **anota la persona que revisa**, mirando el comprobante |
| Estado, quién revisó, cuándo y motivo del rechazo | Se llenan al aprobar o rechazar |

## 5. Reglas de negocio

### Subida
1. Solo se aceptan **JPG, PNG y PDF**. El tipo se comprueba por el contenido del archivo (firma), no por la extensión ni por lo que declare el navegador.
2. Tamaño máximo **5 MB** por archivo (decidido, pregunta 5). Un archivo por comprobante.
3. Solo se puede subir un comprobante a un cobro **pendiente**. Para un cobro `pagado` o `anulado` se rechaza (409).
4. Un cobro puede tener **varios comprobantes** (por ejemplo, tras un rechazo la familia sube otro), pero **solo uno aprobado**.
5. El archivo se guarda en `data/comprobantes/` con un nombre aleatorio. Nunca se usa el nombre original como ruta.
6. Si la huella SHA-256 ya existe en otro comprobante (de cualquier cobro), el sistema **avisa** a quien revisa; no lo bloquea al subir, porque una familia puede reenviar el mismo archivo por error.
7. Subir un comprobante no cambia el estado del cobro.
7 bis. Un cobro admite como máximo **10 comprobantes `pendiente`** a la vez. El 11.º se rechaza con el mensaje «Este cobro ya tiene demasiados comprobantes pendientes. Revíselos primero.» (error en el campo del archivo).

### Revisión
8. La secretaría o el admin abre el comprobante, lo compara con el cobro y anota monto, fecha y número de operación.
9. **Aprobar** exige que el monto anotado sea **igual al monto del cobro**. Si es distinto no se puede aprobar; se rechaza con motivo (no hay pagos parciales en esta versión, pregunta 3).
10. **Aprobar** exige número de operación. No puede repetirse en otro comprobante ya aprobado: se rechaza el intento con el aviso «Ese número de operación ya se usó» (equivale a la regla de `banco_ref` duplicado, T8). El número se guarda tal como lo escribió quien revisa (para mostrarlo) y en una **forma canónica** para comparar: minúsculas, solo letras y dígitos (sin espacios, guiones, puntos ni barras) y sin ceros a la izquierda; así `00-123` y `123` son el mismo número. Si la forma canónica queda vacía (por ejemplo `---` o `000`), es un error en el campo.
11. Al aprobar, en una sola transacción: el comprobante pasa a `aprobado`, el cobro pasa a `pagado` con método `comprobante` y el monto del cobro, y los demás comprobantes `pendiente` de ese cobro pasan a `rechazado` con el motivo automático «El cobro ya fue pagado».
12. **Rechazar** exige un motivo escrito. El comprobante rechazado se conserva (igual que N8) y el cobro sigue pendiente.
13. Un comprobante `aprobado` o `rechazado` no se puede volver a revisar. Corregir una aprobación por error no se resuelve en esta entrega: irá junto con la anulación de cobros (pregunta 6, fuera de alcance).
14. Revisar un comprobante de un cobro que ya se pagó (por efectivo o por otro comprobante) se rechaza (409). Además, cuando un cobro pasa a `pagado` por **cualquier vía** (efectivo, aviso del banco o comprobante), sus comprobantes `pendiente` pasan a `rechazado` con el motivo automático «El cobro ya fue pagado», con fecha de revisión y sin revisor, en la misma transacción.
15. La aprobación es **siempre humana**: ningún proceso automático aprueba comprobantes ni lee su contenido.

### Referencia en la transferencia
16. La familia debe escribir la **referencia del cobro** (`LKY202612000001`) en la glosa de la transferencia cuando el banco lo permita. Quien revisa comprueba que la glosa o el comprobante muestre esa referencia. Si no la muestra, puede aprobar igual si lo verificó por otro medio (el nombre del pagador no vincula el pago, T7), y debe dejarlo anotado en una nota.
17. El sistema muestra la referencia, el monto y la fecha de vencimiento en una pantalla pensada para enviarla a la familia (texto para copiar por WhatsApp). No incluye el nombre del estudiante en lo que se comparte hacia fuera, solo en la pantalla interna.

### Privacidad y acceso a los archivos
18. Los archivos **no están en `public/`**. Solo se entregan por una ruta con login y permiso `pagos.revisar`.
19. La respuesta que entrega el archivo envía `Content-Type` según el tipo real, `X-Content-Type-Options: nosniff` y `Cache-Control: private, no-store`. Las imágenes se muestran dentro de la página; los PDF se descargan o se abren en visor del navegador sin ejecutar nada.
20. **Ningún comprobante se envía a servicios externos** (ni OCR, ni almacenamiento en la nube, ni correo con el archivo adjunto). Es la misma regla T6, porque un comprobante puede mostrar nombre, cuenta y número de documento.
21. Se registra en auditoría: subir, aprobar, rechazar y **ver o descargar** un comprobante, con usuario y fecha.
22. El nombre original del archivo y las notas se muestran siempre escapados (EJS `<%= %>`) para evitar que un nombre malicioso inyecte HTML.

### Interacción con el resto del sistema
23. El método de pago `comprobante` aparece en los cobros, morosos y reportes igual que `efectivo` y `qr`. El reporte del periodo cuenta lo cobrado por comprobante dentro de «cobrado».
24. Configuración `modo_pago` (decidido, pregunta 2): `comprobantes` (predeterminado) o `qr`. En modo `comprobantes` se ocultan el botón «Generar QR» y la ruta `POST /cobros/:id/qr`, y `POST /api/pagos/notificacion` responde 503 aunque exista `WEBHOOK_SECRET`. Los datos y el código existentes no se tocan.
25. Los cobros ya pagados por `qr` o `efectivo` no cambian.

### Subida por la familia (fase 2: dirección acordada, **no se implementa en esta entrega**; pregunta 1)
26. La secretaría genera un **enlace de pago por cobro** con token aleatorio y vigencia corta. La página pública muestra solo periodo, monto, vencimiento y referencia; **no muestra nombre del estudiante ni del tutor**.
27. La página pública permite subir un archivo (reglas 1 a 5), con límite de envíos por IP y campo trampa, igual que el registro por QR. El comprobante queda `pendiente` y origen `tutor`.
28. El enlace deja de servir cuando el cobro se paga o el token vence. No permite ver ni descargar comprobantes, solo subir.

## 6. Flujos

**Flujo de la secretaría (fase 1)**
```
Familia                  Secretaría                       Sistema
   |-- paga por banco ----->|                                  |
   |-- envía comprobante -->|                                  |
   |   (WhatsApp / en mano) |-- abre el cobro pendiente ------>|
   |                        |-- sube el archivo --------------> guarda privado, estado pendiente
   |                        |-- abre el comprobante ----------> muestra archivo + datos del cobro
   |                        |-- anota monto, fecha, nº op. --->|
   |                        |-- (a) aprueba -----------------> cobro pagado (comprobante)
   |                        |-- (b) rechaza con motivo ------> cobro sigue pendiente
   |<-- «falta un dato» ----|                                  |
```

**Bandeja de revisión:** `/comprobantes` lista los pendientes, del más antiguo al más nuevo, con estudiante, periodo, monto del cobro y origen. Es el equivalente a `/pagos/revision`.

## 7. Criterios de aceptación

| # | Dado | Cuando | Entonces |
|---|---|---|---|
| C1 | Cobro pendiente | Secretaría sube un JPG de 1 MB | Comprobante `pendiente`; el cobro sigue pendiente |
| C2 | Cobro pendiente | Sube un `.exe` renombrado a `.jpg` | Rechazado: tipo no permitido |
| C3 | Cobro pendiente | Sube un archivo de 6 MB | Rechazado: supera el máximo |
| C4 | Cobro pagado | Se intenta subir un comprobante | Rechazo (409) |
| C5 | Cobro con un comprobante rechazado | Se sube otro | Quedan dos comprobantes; el nuevo `pendiente` |
| C6 | Mismo archivo ya subido en otro cobro | Se sube de nuevo | Se guarda y la revisión muestra el aviso de archivo repetido |
| C7 | Comprobante pendiente, monto anotado igual al del cobro, nº de operación nuevo | Se aprueba | Comprobante `aprobado`; cobro `pagado`, método `comprobante`, monto del cobro; auditoría registrada |
| C8 | Comprobante pendiente | Se aprueba con monto distinto al del cobro | Rechazo; nada cambia |
| C9 | Comprobante pendiente | Se aprueba sin número de operación | Rechazo con error en el campo |
| C10 | Otro comprobante ya aprobado con el nº de operación «123» | Se aprueba este con «123» | Rechazo: número de operación ya usado |
| C11 | Cobro con dos comprobantes pendientes | Se aprueba uno | El otro pasa a `rechazado` con motivo automático |
| C12 | Comprobante pendiente | Se rechaza sin motivo | Rechazo con error en el motivo |
| C13 | Comprobante pendiente | Se rechaza con motivo | `rechazado`; el cobro sigue pendiente; el archivo se conserva |
| C14 | Comprobante ya aprobado | Se intenta aprobar o rechazar otra vez | Rechazo (409) |
| C15 | Cobro pagado en efectivo, comprobante pendiente anterior | Se paga en efectivo; luego se intenta aprobar el comprobante | El comprobante ya quedó `rechazado` (motivo automático); aprobarlo da 409 y el cobro no cambia |
| C16 | Sin sesión | Se pide un archivo de comprobante | Redirige al login; no entrega el archivo |
| C17 | Docente con sesión | Abre `/comprobantes` o pide un archivo | Acceso denegado |
| C18 | Secretaría con sesión | Pide un archivo | Se entrega con `nosniff` y `no-store`; queda en auditoría |
| C19 | Nombre original `<script>alert(1)</script>.png` | Se muestra el comprobante | El texto aparece escapado; no se ejecuta |
| C20 | `modo_pago = comprobantes` | Se abre un cobro pendiente | No aparece «Generar QR» y el aviso del banco responde 503 |
| C21 | Cobro pagado por comprobante | Se consulta el reporte del periodo | Cuenta en «cobrado» |
| C22 | (Fase 2) Enlace de pago vigente | Una familia abre el enlace | Ve periodo, monto y referencia; no ve nombres |
| C23 | (Fase 2) Cobro ya pagado | Se abre el enlace | Mensaje de que ya no está disponible; no permite subir |

## 8. Decisiones y preguntas abiertas

Respondidas por la dueña el 2026-12-11: aceptó las recomendaciones del equipo técnico en todas las preguntas salvo la 8, que sigue abierta. Las decisiones están en [decisiones.md](../decisiones.md) (N10) y lo pendiente en su tabla de pendientes.

| # | Pregunta | Decisión |
|---|---|---|
| 1 | ¿Quién sube el comprobante? | **Fase 1: solo secretaría y admin.** La fase 2 (enlace por cobro para la familia, reglas 26 a 28) queda acordada como dirección, pero no se implementa ahora |
| 2 | ¿Se conserva el QR y el aviso del banco? | **Sí**, con el interruptor `modo_pago` (regla 24); predeterminado `comprobantes` |
| 3 | ¿Pagos parciales? | **No** en esta versión; el monto anotado debe ser igual al del cobro |
| 4 | ¿Cómo se verifica que el comprobante es verdadero? | **Procedimiento de la secretaría:** contrastar el número de operación con la app o el extracto del banco antes de aprobar. La app no lo verifica |
| 5 | ¿Tamaño y formatos? | **5 MB; JPG, PNG y PDF** |
| 6 | ¿Cómo se corrige un comprobante aprobado por error? | **Se resuelve junto con la anulación de cobros** (pendiente de cobros.md, pregunta 1); fuera de esta entrega |
| 7 | ¿Cuánto tiempo se guardan? | **5 años**, a confirmar con quien lleve la contabilidad. La entrega no implementa el borrado automático |
| 8 | ¿Banco y cuenta o QR estático de la academia? | **ABIERTA.** Ver abajo |
| 9 | ¿Respaldos? | **Sí:** el respaldo debe incluir `data/comprobantes/` junto con `data/lucky.db` |

### Pregunta 8 abierta: cómo afecta a la implementación

La pantalla de «datos para pagar» (regla 17) debe mostrar banco, cuenta o QR estático. Mientras no haya respuesta:

- Esos datos **no van en el código**: se guardan en la configuración (`src/services/settings.js`) como texto libre editable por el admin, por ejemplo `datos_pago` (texto) y, si aplica, una imagen de QR estático.
- Si `datos_pago` está vacío, la pantalla muestra solo referencia, monto y vencimiento, con el aviso «Falta configurar los datos de pago» para el admin.
- La dueña puede llenarlos después sin cambiar código. No bloquea el resto de la funcionalidad.

## 9. Fuera de alcance

- Leer el comprobante con OCR o IA (implicaría enviar datos a un servicio externo o instalar OCR local; queda para otra versión).
- Verificar automáticamente con el banco que la transferencia existe (eso es la integración con Bisa).
- Pagos parciales y pagos de varios meses con un solo comprobante.
- Anular o revertir un pago aprobado (pregunta 6, junto con la anulación de cobros).
- Subida del comprobante por la familia con enlace público (fase 2, reglas 26 a 28 y casos C22 y C23).
- Borrado automático al cumplirse la conservación (pregunta 7).
- Recibos o facturas para la familia.
- Recordatorios automáticos de pago (Fase 3).

## 10. Notas técnicas para quien implemente

- Tabla nueva `comprobantes` con `cobro_id`, `archivo`, `nombre_original`, `mime`, `tamano`, `sha256`, `origen`, `subido_por`, `subido_at`, `monto`, `fecha_pago`, `nro_operacion`, `nota`, `estado`, `motivo_rechazo`, `revisado_por`, `revisado_at`. Se agregó `nro_operacion_canon` (forma canónica, ver regla 10) y el índice único parcial va sobre esa columna donde `estado = 'aprobado'`. Si existe una base con la tabla anterior, `openDatabase` agrega la columna y la rellena.
- Reutilizar `marcarPagado()` de `src/services/payments.js` con `metodo: 'comprobante'`; la aprobación va dentro de `tx()`.
- Se usa `multer` 2.5.0 (compatible con Express 5) con almacenamiento en memoria y límites (5 MB, un archivo); la firma del archivo se comprueba antes de escribirlo en disco, con permisos `0700` en la carpeta y `0600` en el archivo. Multer corre antes de `csrf()` solo en la subida, con sesión y permiso ya comprobados (decisión T11).
- Agregar `data/comprobantes/` a `.gitignore` (si no queda cubierto por `data/`).
- Una carpeta por mes (`data/comprobantes/2026-12/`) facilita respaldos y la retención.
- Las pruebas van en `test/comprobantes-*.test.js`, divididas por tema (subida, revisión, reglas, rutas HTTP y seguridad HTTP), con las ayudas comunes en `test/ayudas-comprobantes.js`: reglas de negocio con la base en memoria y rutas por HTTP como en `test/http.test.js`.

## 11. Pruebas

Los casos manuales están en [qa.md](../qa.md), sección 8 (por ejecutar a mano). Las pruebas automáticas están en `test/comprobantes-*.test.js`.
