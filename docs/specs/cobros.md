# Spec · Cobros mensuales y pagos

Written for: desarrolladores que mantienen el sistema y QA que valida cobros y pagos.
Estado: implementada en la versión actual. El QR de pago usa un proveedor de prueba; la integración con Bisa QR está pendiente.
Fuente: `src/services/billing.js`, `src/services/payments.js`, `src/app.js` (aviso del banco), `src/routes.js` (rutas de cobros).

## 1. Objetivo

Cobrar la mensualidad de cada estudiante activo con una referencia única, registrar el pago cuando llega (en efectivo, por QR o por aviso del banco) y evitar que un mismo pago se aplique dos veces.

## 2. Actores

| Actor | Qué hace | Permiso |
|---|---|---|
| Secretaría | Genera cobros, registra pagos en efectivo, genera QR, revisa avisos | `cobros.gestionar`, `pagos.revisar` |
| Admin | Lo mismo que secretaría | igual |
| Banco | Envía avisos de pago a `POST /api/pagos/notificacion` | `X-Webhook-Secret` |
| Docente | Sin acceso | — |

## 3. Conceptos

- **Cobro:** una mensualidad de un estudiante para un mes (periodo `AAAA-MM`). Estados: `pendiente`, `pagado`, `anulado`.
- **Referencia:** `LKY` + año y mes + id del estudiante con 6 dígitos. Ejemplo: `LKY202612000001`. Es única por estudiante y mes, y es la clave que vincula cualquier pago con su cobro.
- **Monto mensual:** monto base de la categoría menos el descuento del estudiante (0 a 100 %), redondeado.
- **QR de pago:** código generado para un cobro pendiente. Un cobro tiene como máximo un QR vigente; si ya existe uno, se reutiliza.
- **Aviso del banco:** mensaje del banco con `evento_id`, referencia, monto y, opcionalmente, `banco_ref` (número de movimiento del banco).

## 4. Reglas de negocio

### Generación de cobros
1. Se crea un cobro por **cada estudiante activo** para el periodo elegido.
2. Los estudiantes inactivos no reciben cobro.
3. Generar otra vez el mismo mes **no duplica** cobros: los existentes se omiten.
4. El vencimiento es el día configurado (por defecto 10), sin pasar del último día del mes. La configuración acepta días 1 a 28.
5. El monto se **guarda en el cobro** al generarlo. Cambiar el monto base o el descuento después no modifica los cobros ya creados.
6. El periodo debe tener formato `AAAA-MM`; si no, se rechaza.

### Pago en efectivo
7. Solo se puede registrar pago en efectivo sobre un cobro **pendiente**.
8. El pago queda con el monto del cobro y método `efectivo`.
9. Registrar el pago de nuevo sobre el mismo cobro se **rechaza** (409).

### QR de pago
10. Solo se genera QR para cobros **pendientes**.
11. El QR no incluye el nombre del estudiante; solo referencia, monto y glosa `Mensualidad AAAA-MM`.
12. Si el cobro ya tiene un QR vigente, no se crea otro.
13. Si el proveedor falla (por ejemplo, Bisa no configurado), se muestra el error y no se guarda nada.

### Aviso del banco
14. El aviso exige `X-Webhook-Secret` correcto. Sin secreto configurado responde 503; con secreto incorrecto responde 401.
15. Los campos obligatorios son `evento_id`, `referencia` y `monto` (entero mayor que cero). Si faltan, se rechaza.
16. **Idempotencia:** el mismo `evento_id` no se aplica dos veces (`duplicado`). Un `banco_ref` que ya se aplicó con otro evento también se marca `duplicado`.
17. El pago se vincula **solo por referencia**, nunca por nombre del pagador.
18. Resultados posibles:

| Resultado | Cuándo | Efecto en el cobro |
|---|---|---|
| `aplicado` | Referencia existe, pendiente, monto igual | Pasa a `pagado` por QR |
| `duplicado` | Mismo `evento_id` o mismo `banco_ref` ya aplicado | Ninguno |
| `ya_pagado` | El cobro ya estaba pagado | Ninguno |
| `anulado` | El cobro está anulado | Ninguno |
| `monto_no_coincide` | El monto del aviso es distinto | Ninguno; queda para revisión |
| `referencia_desconocida` | No existe cobro con esa referencia | Ninguno; queda para revisión |

19. Todo aviso se guarda en el historial (`notificaciones_banco`), incluidos los que no se aplican.
20. Al pagar, los QR pendientes de ese cobro pasan a `pagado`.

### Morosos y reportes
21. Moroso: cobro **pendiente** con vencimiento anterior a hoy. Muestra tutor responsable de pago.
22. El reporte del periodo no cuenta cobros anulados. Cobrado suma el monto pagado; por cobrar suma los pendientes.

## 5. Flujos

**Mensualidad típica**
```
Secretaría                         Sistema
    |-- genera cobros del mes ----->  un cobro por estudiante activo, con referencia
    |-- abre cobro pendiente ------>  muestra monto, vencimiento, referencia
    |-- (a) pago en efectivo ------>  cobro pagado (efectivo)
    |-- (b) genera QR ------------>   QR con referencia y monto
    |        banco envía aviso ---->  aplicado -> cobro pagado (qr)
    |-- revisa avisos con problema > lista en /pagos/revision
```

## 6. Criterios de aceptación

| # | Dado | Cuando | Entonces |
|---|---|---|---|
| C1 | 3 estudiantes activos, 1 inactivo | Se generan cobros del mes | Se crean 3 cobros con referencia y vencimiento día 10 |
| C2 | Cobros del mes ya generados | Se generan otra vez | 0 creados; se omiten los existentes |
| C3 | Estudiante con descuento 20 % en ODI 1 (Bs 250) | Se generan cobros | Monto Bs 200 |
| C4 | Cobro generado con Bs 250 | Se cambia el monto base a Bs 300 | El cobro sigue en Bs 250 |
| C5 | Periodo `2027-13` | Se genera | Error de periodo no válido |
| C6 | Cobro pendiente | Pago en efectivo | `pagado`, método efectivo, monto del cobro |
| C7 | Cobro ya pagado | Pago en efectivo otra vez | Rechazo (409) |
| C8 | Cobro pendiente | Se genera QR | Se crea un QR; el payload no contiene el nombre del estudiante |
| C9 | Cobro con QR vigente | Se genera QR otra vez | Se devuelve el mismo QR |
| C10 | Cobro pagado | Se genera QR | Rechazo (409) |
| C11 | Aviso sin secreto configurado | Llega aviso | 503 |
| C12 | Aviso con secreto incorrecto | Llega aviso | 401 |
| C13 | Aviso válido, referencia pendiente, monto exacto | Llega | `aplicado`; cobro `pagado` por QR |
| C14 | Mismo aviso enviado dos veces | Llega el segundo | `duplicado`; sin cambios |
| C15 | Aviso con monto diferente | Llega | `monto_no_coincide`; cobro sigue pendiente; aparece en revisión |
| C16 | Aviso con referencia inventada | Llega | `referencia_desconocida`; aparece en revisión |
| C17 | Cobro ya pagado en efectivo | Llega aviso por el mismo cobro | `ya_pagado`; el pago en efectivo no cambia |
| C18 | Pago por aviso del banco | Llega con nombre de pagador distinto al del estudiante | Se aplica igual; el nombre solo se guarda como dato |
| C19 | Cobro pendiente con vencimiento pasado | Se consulta morosos | Aparece con tutor responsable |
| C20 | Secretaría o admin | Abre `/cobros` | Acceso permitido; docente recibe acceso denegado |

## 7. Fuera de alcance (versión actual)

- Integración real con Bisa QR. Hoy el QR es de prueba y no cobra.
- Envío automático de recordatorios de pago (Fase 3).
- Anular cobros desde la pantalla. El estado `anulado` existe en el modelo y en las reglas, pero no hay una ruta para anularlos.
- Pagos parciales. Un cobro se paga completo o no se paga.
- Facturas o recibos para la familia.

## 8. Preguntas abiertas

1. ¿Cómo se anula un cobro (por ejemplo, un estudiante que se retira a mitad de mes)? Hoy no hay pantalla para eso.
2. ¿Qué pasa con un cobro cuando el estudiante se pasa a inactivo después de generarlo? Hoy el cobro sigue pendiente.
3. ¿Se aceptan pagos parciales?
4. ¿Debe la secretaría poder registrar un pago en efectivo con monto distinto al del cobro?
5. ¿Cuántos días de gracia hay antes de marcar a alguien como moroso? Hoy, desde el día siguiente al vencimiento.

## 9. Pruebas

Los casos manuales están en [qa.md](../qa.md), secciones 4 a 6. Las pruebas automáticas están en `test/core.test.js` (pagos, idempotencia, efectivo) y `test/http.test.js` (aviso del banco por HTTP).
