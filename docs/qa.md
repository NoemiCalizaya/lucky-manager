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

---

## Registro de ejecuciones

| Fecha | Quién | Versión / commit | Casos fallidos | Notas |
|---|---|---|---|---|
| | | | | |
