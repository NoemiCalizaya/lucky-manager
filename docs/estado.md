# Estado del sistema · Lucky Manager

Para: lead de Lucky Academia de Inglés.
Fecha de corte: dic 2026.

## Resumen

El sistema de gestión está construido hasta la **Fase 2** de la propuesta (registro, cobros y pagos). Funciona en la computadora de la academia y sus pruebas automáticas pasan. **Todavía no está en internet** y **no está conectado al banco real**, así que hoy no cobra dinero de verdad.

| Fase | Contenido | Estado |
|---|---|---|
| 1 · Base | Acceso por roles, registro de estudiantes y tutores, categorías ODI por edad, listados, búsqueda, exportación a Excel, auditoría | Construida |
| 2 · Cobros | Cobros mensuales, referencia única, QR de pago, pagos en efectivo, aviso del banco sin duplicados, morosos y reportes | Construida; falta conectar al banco real |
| Registro por QR | Padres se inscriben desde su teléfono; la secretaría aprueba cada solicitud | Construida; en pruebas |
| 3 · Extras | Notificaciones por WhatsApp o correo, grupos y asistencia, portal de padres | No iniciada |

## Qué ya puede hacer la academia

- **Registrar estudiantes** con su categoría (ODI 1, 2 o 3) calculada por edad, y asociarles uno o varios tutores, con un responsable de pago.
- **Recibir inscripciones por QR:** los padres escanean un código impreso, llenan el formulario desde su teléfono y la secretaría aprueba o rechaza. Nada entra al sistema sin aprobación.
- **Generar los cobros del mes** para todos los estudiantes activos, con vencimiento el día 10.
- **Registrar pagos en efectivo** desde la ficha del cobro.
- **Revisar avisos de pago** que el banco envía, y ver los que requieren atención (monto distinto, referencia que no existe).
- **Ver morosos y reportes** por periodo, y exportar listados a Excel.
- **Auditar** quién hizo cada cambio importante.

## Qué falta antes de usarlo con familias reales

| Pendiente | Qué implica | Responsable | Bloquea |
|---|---|---|---|
| Pruebas manuales del registro por QR desde teléfonos reales | Confirmar que los padres pueden inscribirse | Equipo técnico y secretaría | Lanzamiento del registro |
| Conexión con Bisa QR | El banco debe entregar la documentación técnica y las credenciales | Academia y banco | Cobros reales por QR |
| Publicación en internet con HTTPS | Para que el QR funcione fuera de la red de la academia | Equipo técnico | Registro desde casa |
| Respaldos diarios de la base de datos | Evitar pérdida de datos de estudiantes y pagos | Equipo técnico | Uso diario |
| Revisión legal del consentimiento | El texto de consentimiento para menores debe revisarlo un asesor | Lead | Registro con familias |
| Confirmación de montos | Los montos actuales (Bs 250 y Bs 300) son de ejemplo | Lead | Cobros reales |

## Decisiones que necesitamos del lead

1. **Montos mensuales** por categoría. Hoy: ODI 1 y 2, Bs 250; ODI 3, Bs 300.
2. **Día de vencimiento.** Hoy: día 10 de cada mes.
3. **Texto del consentimiento** para datos de menores. Necesita revisión de un asesor legal antes de usarse.
4. **Quién aprueba inscripciones** por QR: hoy lo hace la secretaría (y el admin). ¿Es correcto?
5. **Quién ve datos médicos y de emergencia.** Hoy: admin y secretaría, no docentes.

El detalle de cada decisión, con su motivo, está en [docs/decisiones.md](decisiones.md).

## Riesgos

- **Datos de menores:** el sistema guarda nombres, fechas de nacimiento, alergias y contactos. Hay que cuidar el equipo donde corre y los respaldos.
- **Dependencia del banco:** sin la documentación de Bisa QR, los pagos siguen siendo en efectivo o por aviso manual.
- **Operación en una sola computadora:** si esa computadora falla sin respaldo, se pierde la información. Por eso el respaldo es prioritario.
- **Pruebas:** las pruebas automáticas cubren la lógica, pero el flujo completo (teléfono, QR, aprobación, pago) aún no se ha probado con personas reales. Las pruebas están en [docs/qa.md](qa.md).

## Próximos pasos sugeridos

1. Completar las pruebas del registro por QR desde teléfonos reales.
2. Confirmar montos, vencimiento y texto del consentimiento.
3. Pedir la documentación técnica a Bisa QR.
4. Definir dónde se publicará el sistema y cómo se harán los respaldos.
5. Decidir si la Fase 3 entra en el siguiente ciclo.

---

Última actualización: dic 2026. Este documento se actualiza cuando cambia el estado de una fase o se toma una decisión.
