# Spec · Registro de estudiantes por QR

Written for: desarrolladores que mantienen el sistema y QA que valida el flujo.
Estado: implementada en la versión actual; pendiente de pruebas con teléfonos reales.
Fuente: `src/registro-routes.js`, `src/services/registro.js`, `src/services/students.js`.

## 1. Objetivo

Que los padres inscriban a su hijo desde su teléfono escaneando un código QR impreso en la academia, sin crear una cuenta ni llamar por teléfono. La secretaría revisa cada inscripción antes de que se convierta en estudiante.

## 2. Actores

| Actor | Qué hace | Permiso |
|---|---|---|
| Padre, madre o tutor | Escanea el QR y llena el formulario | Público, sin login |
| Secretaría | Crea enlaces, revisa, aprueba o rechaza solicitudes | `estudiantes.editar` |
| Admin | Lo mismo que secretaría, y puede corregir la categoría | `estudiantes.editar` + `estudiantes.categoria` |
| Docente | Sin acceso a este flujo | — |

## 3. Conceptos

- **Enlace de registro:** dirección con un token aleatorio de 24 bytes, con etiqueta (ej. «Inscripciones enero 2027»), vigencia en días (1 a 365, por defecto 30) y estado activo/inactivo. El QR codifica esa dirección.
- **Solicitud de inscripción:** lo que envía el padre. Estados: `pendiente`, `aprobada`, `rechazada`. **Una solicitud no es un estudiante.**
- **Categoría:** la asigna la edad al enviar. El público no la puede elegir.

## 4. Reglas de negocio

1. Un enlace solo acepta envíos si está **activo** y **no ha vencido**.
2. El público **nunca** elige la categoría; se calcula con la fecha de nacimiento.
3. Un envío **no crea** estudiante, tutor ni cobro. Solo crea la solicitud.
4. Solo se puede aprobar o rechazar una solicitud **pendiente**. Una revisada no cambia.
5. Al aprobar, se crean estudiante y tutor con las mismas reglas que el alta interna.
6. El consentimiento es obligatorio. Su fecha es la de **aprobación** de la solicitud; la del envío queda guardada en la solicitud.
7. Un rechazo exige motivo. Los rechazados no se borran.
8. Desactivar un enlace no borra las solicitudes ya enviadas; siguen pendientes.
9. Máximo **5 envíos cada 15 minutos por IP** en el formulario público.
10. Campo trampa oculto (`website`): si llega con contenido, se responde como éxito y no se guarda nada.

## 5. Flujo

```
Secretaría              Padre (teléfono)                 Sistema
    |                         |                              |
    |-- crea enlace --------------------------------------->  guarda token, vigencia
    |<-- muestra QR --------------------------------------- |
    |                         |-- escanea QR -------------->  /registro/:token
    |                         |<-- formulario ------------- |
    |                         |-- envía ------------------->  valida, crea SOLICITUD pendiente
    |                         |<-- «Solicitud recibida» --- |
    |-- revisa solicitud -------------------------------->   /solicitudes
    |-- aprueba ------------------------------------------>  crea ESTUDIANTE + TUTOR, solicitud aprobada
    |   o rechaza (con motivo) ---------------------------> solicitud rechazada
```

## 6. Datos del formulario

**Estudiante:** nombres y apellidos (mínimo 3 caracteres), fecha de nacimiento, documento, colegio y curso, nivel de inglés, alergias, contacto de emergencia (nombre y celular).

**Tutor:** nombre (mínimo 3), documento, celular (6 a 20 dígitos), correo (opcional, formato válido), parentesco.

**Consentimiento:** casilla obligatoria de autorización del padre, madre o tutor.

Reglas de validación relevantes:
- La edad calculada debe estar dentro del rango de alguna categoría (hoy 4 a 16 años). Fuera de rango, el formulario muestra un error y no guarda nada.
- El documento del estudiante no puede repetirse entre estudiantes existentes.

## 7. Criterios de aceptación

| # | Dado | Cuando | Entonces |
|---|---|---|---|
| A1 | Enlace activo y vigente | Un padre envía el formulario válido | Se crea una solicitud `pendiente`; no aparece estudiante ni cobro nuevo |
| A2 | Enlace desactivado | Se abre el formulario | Respuesta de enlace no disponible; no acepta envío |
| A3 | Enlace vencido | Se abre el formulario | Igual que A2 |
| A4 | Token inventado | Se abre `/registro/<token>` | Página de error (410), sin datos |
| A5 | Edad 12 años | Se envía | Categoría ODI 2 asignada automáticamente |
| A6 | Edad fuera de rango | Se envía | Error en fecha de nacimiento; nada se guarda |
| A7 | Sin consentimiento | Se envía | Error; nada se guarda |
| A8 | Campo trampa lleno | Se envía | Redirige a «gracias»; nada se guarda |
| A9 | Seis envíos desde la misma IP en 15 min | Se envía el sexto | Respuesta 429 con mensaje de espera |
| A10 | Solicitud pendiente | Secretaría aprueba | Se crea estudiante y tutor; solicitud pasa a `aprobada` con el id del estudiante |
| A11 | Solicitud ya aprobada | Se intenta aprobar otra vez | Rechazo (409), sin duplicar |
| A12 | Solicitud pendiente | Secretaría rechaza sin motivo | Error; sigue pendiente |
| A13 | Solicitud pendiente | Secretaría rechaza con motivo | Estado `rechazada`, motivo guardado, no se borra |
| A14 | Secretaría aprueba enviando otra categoría | Aprueba | La categoría se mantiene la calculada por edad (el cambio se ignora sin error); solo admin puede corregirla |
| A15 | Solicitud aprobada | Se revisa el estudiante | La fecha de consentimiento es la de aprobación |
| A16 | Docente | Intenta abrir `/enlaces` o `/solicitudes` | Acceso denegado |

## 8. Fuera de alcance (versión actual)

- Notificaciones al padre cuando se aprueba o rechaza (Fase 3).
- Que el padre vea el estado de su solicitud.
- Subir documentos (certificados, foto) desde el formulario.
- Reenviar un QR por correo o WhatsApp.

## 9. Preguntas abiertas

1. ¿Cuánto debe durar la vigencia por defecto del enlace? Hoy: 30 días.
2. ¿Debe la página de «gracias» indicar cuándo se contactará a la familia?
3. ¿El límite de 5 envíos por IP es suficiente para una academia con varias familias desde el mismo Wi-Fi? (Muchas familias desde una misma red pueden bloquearse entre sí.)
4. ¿El texto del consentimiento debe ser revisado por un asesor legal antes de usarse? (Ver [decisiones.md](../decisiones.md), N7.)

## 10. Pruebas

Los casos manuales están en [qa.md](../qa.md), sección 3. Las pruebas automáticas están en `test/registro.test.js` y `test/http.test.js`.
