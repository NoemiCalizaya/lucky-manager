# Casos de prueba manuales · Lucky Manager

Para: equipo de QA y quien revisa cambios antes de usarlos en la academia.

Estos casos complementan `npm test` (31 pruebas automáticas). Cubren lo que las pruebas automáticas no ven: pantallas, el teléfono escaneando un QR y el flujo completo de punta a punta.

## Antes de empezar

- Servidor corriendo con `npm start`. Para probar desde el teléfono, abre `http://<IP-de-tu-PC>:3000` (no `localhost`) y usa la misma Wi-Fi. Ver `HANDOFF.md`.
- Usa **datos ficticios**. Los formularios de registro guardan datos de menores; nunca uses datos reales de estudiantes o familias en pruebas.
- Las pruebas que cambian datos (pagos, aprobaciones) se hacen sobre estudiantes de prueba. Si la base de datos tiene datos reales, haz una copia de `data/lucky.db` antes.

## Convenciones

- **Resultado esperado:** lo que debe pasar. Si no pasa, el caso falla.
- **Estado:** `[ ]` pendiente, `[x]` aprobado, `[!]` falla (anota el problema y la fecha).

---

## 1. Acceso y roles

| # | Caso | Pasos | Resultado esperado | Estado |
|---|---|---|---|---|
| 1.1 | Login correcto | Entrar a `/login` con usuario y contraseña válidos | Muestra el panel principal | [ ] |
| 1.2 | Contraseña incorrecta | Probar una contraseña errónea | Mensaje de error, no inicia sesión | [ ] |
| 1.3 | Bloqueo tras intentos | Fallar 5 veces seguidas | La cuenta queda bloqueada temporalmente aunque la contraseña sea correcta después | [ ] |
| 1.4 | Rol docente | Entrar como docente | Solo consulta de estudiantes; no ve tutores ni datos sensibles (alergias, contacto de emergencia); no puede crear cobros, enlaces ni solicitudes | [ ] |
| 1.5 | Rol secretaría | Entrar como secretaria | Puede registrar estudiantes, tutores, cobros, pagos, enlaces y solicitudes; no puede cambiar la configuración de categorías | [ ] |
| 1.6 | Ruta sin permiso | Como docente, abrir `/cobros` directamente | Acceso denegado | [ ] |
| 1.7 | Cerrar sesión | Usar la opción de salir | Al volver a una ruta interna pide login | [ ] |
| 1.8 | Cambiar contraseña por consola | Con la cuenta bloqueada o con contraseña olvidada, correr `npm run manage -- cambiar-password <usuario>` e ingresar una nueva | La contraseña anterior ya no entra, la nueva sí y el bloqueo desaparece; con un usuario inexistente o menos de 8 caracteres muestra error y no cambia nada | [ ] |

## 2. Registro de estudiantes (interno)

| # | Caso | Pasos | Resultado esperado | Estado |
|---|---|---|---|---|
| 2.1 | Alta válida | Crear estudiante con nombres, fecha de nacimiento y un tutor responsable de pago | Aparece en el listado con su categoría ODI | [ ] |
| 2.2 | Categoría por edad | Probar edades 4, 7, 8, 12, 13 y 16 | 4–7 → ODI 1; 8–12 → ODI 2; 13–16 → ODI 3. Edades 3 y 17 deben rechazarse con error de fecha de nacimiento y sin guardar nada | [ ] |
| 2.3 | Categoría manual | Corregir la categoría de un estudiante (admin o secretaría) | Se guarda como manual y no cambia al recalcular | [ ] |
| 2.4 | Un solo responsable de pago | Asignar un segundo responsable de pago | Solo queda uno activo | [ ] |
| 2.5 | No quitar el último tutor | Intentar quitar el único tutor | Lo impide | [ ] |
| 2.6 | Búsqueda y filtros | Buscar por nombre y filtrar por categoría | Resultados coinciden | [ ] |
| 2.7 | Exportar CSV | Exportar el listado | Archivo abre en Excel con separador `;` y acentos correctos | [ ] |
| 2.8 | Auditoría | Crear o editar un estudiante, luego revisar `/auditoria` | Aparece el registro con usuario y fecha | [ ] |

## 3. Enlaces de registro por QR (flujo público)

Este es el flujo para padres desde su teléfono. Es el caso más importante de la versión actual.

| # | Caso | Pasos | Resultado esperado | Estado |
|---|---|---|---|---|
| 3.1 | Crear enlace | Entrar a `/enlaces` y crear un enlace | Aparece en el listado y se abre su QR (`/enlaces/:id/qr`) | [ ] |
| 3.2 | QR apunta a la IP correcta | Leer el QR con el teléfono | La URL empieza por `http://<IP-de-tu-PC>:3000/registro/` (la de `PUBLIC_URL`), no `localhost` | [ ] |
| 3.3 | Abrir formulario sin login | Escanear el QR con el teléfono sin sesión iniciada | El formulario carga sin pedir usuario | [ ] |
| 3.4 | Envío válido | Llenar el formulario con datos ficticios, aceptar el consentimiento y enviar | Redirige a la página de agradecimiento (`/registro/gracias`) | [ ] |
| 3.5 | Sin consentimiento | Enviar sin marcar el consentimiento | Rechaza el envío y muestra el error | [ ] |
| 3.6 | Campo trampa (honeypot) | Enviar el formulario con el campo oculto completado (solo con herramientas de desarrollo) | Se descarta sin crear solicitud | [ ] |
| 3.7 | Límite de envíos | Enviar más de 5 formularios desde la misma IP en 15 minutos | Bloquea los siguientes envíos con un mensaje claro | [ ] |
| 3.8 | No crea estudiante | Después de 3.4, revisar el listado de estudiantes y cobros | No aparece ningún estudiante ni cobro nuevo | [ ] |
| 3.9 | Solicitud pendiente | Entrar a `/solicitudes` | Aparece la solicitud con estado pendiente y los datos enviados | [ ] |
| 3.10 | Aprobar | Abrir la solicitud y aprobarla | Se crea el estudiante con su categoría, tutor y consentimiento con la fecha de aprobación | [ ] |
| 3.11 | Rechazar | Rechazar otra solicitud indicando motivo | Queda rechazada con el motivo guardado; no crea estudiante; no se borra | [ ] |
| 3.12 | Enlace desactivado | Desactivar un enlace y abrir su URL | No acepta nuevos envíos | [ ] |
| 3.13 | Enlace vencido | Abrir un enlace después de su vigencia | No acepta envíos | [ ] |
| 3.14 | Token inválido | Abrir `/registro/token-inventado` | Página de error, sin datos | [ ] |

## 4. Cobros

| # | Caso | Pasos | Resultado esperado | Estado |
|---|---|---|---|---|
| 4.1 | Generar cobros del mes | En `/cobros`, generar cobros del mes siguiente | Un cobro por estudiante activo, con vencimiento el día 10 | [ ] |
| 4.2 | No duplicar | Volver a generar el mismo mes | No crea cobros repetidos | [ ] |
| 4.3 | Solo estudiantes activos | Revisar cobros generados | No aparecen estudiantes inactivos | [ ] |
| 4.4 | Referencia | Revisar la referencia de un cobro | Tiene formato `LKY` + año y mes + número, y es única | [ ] |
| 4.5 | Monto | Revisar el monto | Coincide con la categoría: ODI 1 y ODI 2 = Bs 250, ODI 3 = Bs 300 (montos de ejemplo, pendientes de confirmar con la academia) | [ ] |

## 5. Pagos

| # | Caso | Pasos | Resultado esperado | Estado |
|---|---|---|---|---|
| 5.1 | Pago en efectivo | Abrir un cobro pendiente y registrar pago en efectivo | Pasa a pagado con método efectivo; el resumen de cobros se actualiza | [ ] |
| 5.2 | Pago en efectivo repetido | Intentar registrar pago otra vez en el mismo cobro | Lo rechaza; no duplica | [ ] |
| 5.3 | Generar QR de pago | Abrir un cobro pendiente y generar el QR | Muestra el QR; el texto es de prueba (`LUCKY-MOCK-QR`) | [ ] |
| 5.4 | Aviso del banco válido | Enviar `POST /api/pagos/notificacion` con el secreto correcto, referencia y monto exactos | Responde `aplicado`; el cobro pasa a pagado por QR | [ ] |
| 5.5 | Aviso duplicado | Repetir el mismo `evento_id` | Responde `duplicado`; no cambia nada | [ ] |
| 5.6 | Monto distinto | Aviso con otro monto | Responde `monto_no_coincide`; el cobro sigue pendiente | [ ] |
| 5.7 | Referencia inexistente | Aviso con referencia inventada | Responde `referencia_desconocida` | [ ] |
| 5.8 | Secreto incorrecto | Aviso con otro `X-Webhook-Secret` | Responde 401 | [ ] |
| 5.9 | Webhook sin configurar | Con `WEBHOOK_SECRET` vacío | Responde 503 | [ ] |
| 5.10 | Revisión de avisos | Abrir `/pagos/revision` tras 5.5 y 5.6 | Muestra solo los avisos con problemas, no los aplicados ni duplicados | [ ] |

Para 5.4 a 5.8 se usa `curl` contra `POST /api/pagos/notificacion` con la cabecera `X-Webhook-Secret`. Requiere `WEBHOOK_SECRET` definido en `.env` y reiniciar el servidor. Ejemplo (Git Bash):

```
curl -X POST http://localhost:3000/api/pagos/notificacion -H "Content-Type: application/json" -H "X-Webhook-Secret: <secreto>" -d '{"evento_id":"qa-001","referencia":"<referencia-del-cobro>","monto":250,"banco_ref":"QA-001"}'
```

Cambia `evento_id` en cada prueba distinta; repetirlo es justo lo que prueba 5.5.

## 6. Morosos y reportes

| # | Caso | Pasos | Resultado esperado | Estado |
|---|---|---|---|---|
| 6.1 | Morosos | Con un cobro vencido sin pagar, revisar morosos | Aparece el estudiante con su tutor responsable | [ ] |
| 6.2 | Reporte del periodo | Abrir `/reportes` para un mes | Cifras de cobrado y por cobrar coinciden con los cobros | [ ] |

## 7. Configuración

| # | Caso | Pasos | Resultado esperado | Estado |
|---|---|---|---|---|
| 7.1 | Solo admin cambia categorías | Como secretaria, intentar `/configuracion` | Sin acceso a cambios | [ ] |
| 7.2 | Recalcular categorías | Ejecutar recalcular | Categorías automáticas se actualizan; las manuales no cambian | [ ] |

## 8. Comprobantes de pago (spec [comprobantes.md](specs/comprobantes.md); implementada la fase 1, casos por ejecutar a mano; solo secretaría y admin suben)

| # | Caso | Pasos | Resultado esperado | Estado |
|---|---|---|---|---|
| 8.1 | Subir comprobante válido | Abrir un cobro pendiente y subir un JPG de menos de 5 MB | Queda `pendiente`; el cobro sigue pendiente | [ ] |
| 8.2 | Archivo falso | Renombrar un `.exe` o `.txt` a `.jpg` y subirlo | Lo rechaza por tipo no permitido | [ ] |
| 8.3 | Archivo muy pesado | Subir un archivo de más de 5 MB | Lo rechaza por tamaño | [ ] |
| 8.4 | Cobro ya pagado | Intentar subir un comprobante a un cobro pagado | Lo rechaza | [ ] |
| 8.5 | Aprobar | Anotar monto igual al del cobro y un número de operación; aprobar | Comprobante aprobado; cobro pagado con método comprobante | [ ] |
| 8.6 | Monto distinto | Anotar un monto diferente al del cobro; aprobar | No deja aprobar; nada cambia | [ ] |
| 8.7 | Sin número de operación | Aprobar sin número | Error en el campo | [ ] |
| 8.8 | Número de operación repetido | Aprobar un segundo comprobante con el mismo número que uno aprobado | Lo rechaza con aviso | [ ] |
| 8.9 | Rechazar | Rechazar sin motivo, luego con motivo | Sin motivo no deja; con motivo queda rechazado y el cobro pendiente | [ ] |
| 8.10 | Segundo intento | Subir otro comprobante al cobro rechazado y aprobarlo | Dos comprobantes en el historial; el cobro queda pagado | [ ] |
| 8.11 | Revisar dos veces | Intentar aprobar un comprobante ya aprobado | Lo rechaza | [ ] |
| 8.12 | Archivo repetido | Subir el mismo archivo en dos cobros distintos | La revisión muestra aviso de archivo repetido | [ ] |
| 8.13 | Privacidad del archivo | Copiar la dirección del archivo y abrirla sin sesión | Redirige al login; no muestra el archivo | [ ] |
| 8.14 | Rol docente | Entrar como docente a `/comprobantes` | Acceso denegado | [ ] |
| 8.15 | Auditoría | Subir, ver, aprobar y rechazar | Cada acción aparece en la auditoría con usuario y fecha | [ ] |
| 8.16 | Nombre malicioso | Subir un archivo llamado `<script>alert(1)</script>.png` | El nombre se muestra como texto; no se ejecuta | [ ] |
| 8.17 | Modo sin QR | Con `modo_pago = comprobantes`, abrir un cobro pendiente y llamar al aviso del banco | No hay botón «Generar QR»; el aviso responde 503 | [ ] |
| 8.18 | Reporte | Pagar un cobro con comprobante y abrir `/reportes` | Cuenta en cobrado | [ ] |
| 8.19 | Datos de pago sin configurar | Con `datos_pago` vacío, abrir la pantalla de «datos para pagar» de un cobro | Muestra referencia, monto y vencimiento, y el aviso «Falta configurar los datos de pago» (solo admin) | [ ] |
| 8.20 | Datos de pago configurados | El admin escribe los datos de pago en la configuración y abre la pantalla de un cobro | Aparecen los datos y el texto para copiar por WhatsApp, sin nombre del estudiante | [ ] |
| 8.21 | Subida solo interna (fase 1) | Entrar sin sesión a cualquier ruta de subida de comprobantes | Redirige al login; no existe enlace público para la familia | [ ] |
| 8.22 | Número de operación con otro formato | Aprobar un comprobante con el número «123»; en otro cobro aprobar con «00-123» (o «0 123») | Lo rechaza con «Ese número de operación ya se usó» | [ ] |
| 8.23 | Pago en efectivo con comprobante pendiente | Subir un comprobante a un cobro y, sin revisarlo, registrar el pago en efectivo | El comprobante pasa a rechazado con el motivo «El cobro ya fue pagado» | [ ] |
| 8.24 | Tope de pendientes | Subir 10 comprobantes pendientes al mismo cobro y probar con el 11.º | El 11.º se rechaza con «Este cobro ya tiene demasiados comprobantes pendientes. Revíselos primero.» | [ ] |

---

## 9. UI nueva, fase 1 (spec [ui-nueva.md](specs/ui-nueva.md); casos por ejecutar a mano)

| # | Caso | Pasos | Resultado esperado | OK |
|---|---|---|---|---|
| 9.1 | Menú en escritorio | Entrar como admin y abrir Estudiantes a 1280 px | Columna lateral con «Estudiantes» marcado; «Salir» visible aun al desplazarse | [ ] |
| 9.2 | Menú en celular | A 360 px, abrir el menú; cerrarlo con la X, con Esc y tocando fuera | Se abre como cajón y se cierra de las tres formas | [ ] |
| 9.3 | Menú por rol | Entrar como secretaría y como docente | La secretaría no ve Configuración ni Auditoría; el docente solo ve Estudiantes | [ ] |
| 9.4 | Listado en celular | A 360 px, abrir Estudiantes | Tarjetas con nombre, pago, categoría, edad, estado, tutor y celular; sin desplazamiento horizontal | [ ] |
| 9.5 | Filtros sin resultados | Buscar un texto que no exista | «No hay estudiantes con estos filtros» y botón «Limpiar filtros» | [ ] |
| 9.6 | Ficha: datos médicos | Como admin, abrir una ficha y pulsar «Mostrar datos» | Aparecen las alergias; el contacto de emergencia se ve sin pulsar | [ ] |
| 9.7 | Ficha como docente | Abrir una ficha | No aparecen tutores, contacto de emergencia ni datos médicos | [ ] |
| 9.8 | Agregar y quitar tutor | En la ficha, agregar un tutor y luego quitarlo | Se guarda; al quitar pide confirmación | [ ] |
| 9.9 | Impresión del QR | En el QR de inscripción, vista de impresión | Sin menú ni botones; el QR y el enlace completos | [ ] |

## 10. UI nueva, fase 2 (spec [ui-nueva.md](specs/ui-nueva.md); casos por ejecutar a mano)

| # | Caso | Pasos | Resultado esperado | OK |
|---|---|---|---|---|
| 10.1 | Sección marcada | Como admin, abrir cada entrada del menú y una de sus pantallas de detalle | La entrada correspondiente queda marcada | [ ] |
| 10.2 | Sin desplazamiento horizontal | A 360 px, recorrer todas las pantallas | Solo las tablas anchas se desplazan, dentro de su caja | [ ] |
| 10.3 | Pestañas de cobros | En Cobros, cambiar de mes y pulsar cada pestaña de estado | La lista se filtra y se conserva el mes elegido | [ ] |
| 10.4 | Cobro pendiente y pagado | Abrir un cobro de cada estado | El pendiente ofrece pago, texto para WhatsApp y subida; el pagado muestra fecha y método | [ ] |
| 10.5 | Texto para WhatsApp | En un cobro pendiente, pulsar «Copiar texto» y pegarlo | No incluye el nombre del estudiante | [ ] |
| 10.6 | Aprobar y rechazar comprobante | Subir dos comprobantes; aprobar uno y rechazar otro con motivo | Se guardan como antes; el rechazado conserva el motivo | [ ] |
| 10.7 | Registro público en celular | Escanear el QR y enviar el formulario desde el teléfono | El formulario se lee y se llena sin ampliar; aparece la página de gracias | [ ] |
| 10.8 | Enlace vencido | Abrir un enlace desactivado | Se explica que venció y que pida uno nuevo | [ ] |
| 10.9 | Aprobar inscripción | Aprobar una solicitud pendiente | Pide confirmación y crea el estudiante | [ ] |
| 10.10 | Impresión del QR | En el QR de inscripción, vista de impresión | Sin menú, ruta, título de la página ni botones; QR y enlace completos | [ ] |
| 10.11 | Imprimir otras pantallas | Vista de impresión de Reportes | Sale el título y las tablas, sin menú ni botones | [ ] |
| 10.12 | Acceso y errores | Ingresar con clave errada y abrir una dirección que no existe | Mensajes claros y botón para volver | [ ] |

## Registro de ejecuciones

| Fecha | Quién | Versión / commit | Casos fallidos | Notas |
|---|---|---|---|---|
| | | | | |
