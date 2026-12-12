# UI nueva

Aplicar a las vistas EJS el diseño de `docs/diseno/ui-nueva/`. Es un cambio visual: no cambia rutas, datos ni permisos.

## Fases
- **Fase 1 (hecha, pendiente de revisión de la dueña):** `public/styles.css`, `views/partials/` (menú y campo), `views/estudiantes.ejs` y `views/estudiante_detalle.ejs`.
- **Fase 2 (no iniciada):** las demás vistas. Ya heredan los estilos y el menú nuevos, con su estructura anterior.

## Reglas
- Solo se tocan `views/` y `public/styles.css`.
- Lo que el diseño muestra y el sistema no tiene se omite y se anota aquí.
- Lo que la vista ya tenía y el diseño no muestra se conserva.
- Se conservan `_csrf`, los `name` de los campos, `multipart` en la subida de comprobantes, las confirmaciones, las condiciones `can(...)` y el campo trampa `.hp`.
- El texto para WhatsApp no incluye el nombre del estudiante.
- Sin JavaScript nuevo en el navegador, ni fuentes ni recursos externos.

## Criterios de aceptación (fase 1)
- El menú es una columna lateral desde 900 px de ancho; por debajo se abre con un botón. Muestra a cada rol las mismas secciones que antes.
- A 360 px el listado de estudiantes se ve como tarjetas y ninguna página se desplaza en horizontal (las tablas anchas se desplazan dentro de su caja).
- La ficha muestra los mismos datos que antes, más el cobro del mes en curso y la referencia en el historial (ambos ya existían en el sistema). La columna «Referencia» solo la ve quien tiene `cobros.gestionar`.
- En la ficha, el rol docente no ve tutores, contacto de emergencia ni datos médicos.
- `npm test` en verde.

## Cambios de presentación
- «Solicitudes» se llama «Inscripciones» en el menú (la página conserva su título hasta la fase 2).
- Las alergias o condición médica quedan ocultas hasta pulsar «Mostrar datos».
- En la ficha, «Volver al listado» pasa a ser la ruta «Estudiantes › nombre»; «Editar» es «Editar datos»; «Vincular» es «Guardar tutor»; «Cobros recientes» es «Historial de cobros».
- En listado y ficha las fechas se muestran como dd/mm/aaaa y los meses con nombre.
- El historial trae como máximo 12 cobros; cuando llega a 12 lo dice.
- El contorno de foco sobre fondo claro es más oscuro (#34548f) que el del diseño, para que se vea; en el menú azul se usa el del diseño.

## Omitido del diseño (el sistema no lo tiene)
| En la maqueta | Motivo |
|---|---|
| Panel de «vista rápida» al pulsar un estudiante | No existe; el nombre abre la ficha |
| Filtrar mientras se escribe | Se conserva el botón «Filtrar» |
| Buscar por nombre del tutor | La búsqueda es por nombre o documento del estudiante |
| Cantidad de estudiantes en cada pestaña de categoría | El sistema solo cuenta el total filtrado |
| Estado de pago «Por revisar» y «Anulado» en el listado | El listado solo distingue pagado, pendiente y sin cobro |
| Botón «Retirar» en la ficha | No existe la acción; el estado se cambia en «Editar datos» |
| «Venció el…» | Se muestra «Vencimiento: fecha», sin comparar con hoy |
| «Ver cobro y QR» | Se llama «Ver cobro»: el QR solo existe con `modo_pago = qr` |
| Botón «Cancelar» al agregar tutor | Sin JavaScript; el formulario se cierra con «Agregar tutor» |
| Barra de acciones fija al pie en celular | Las acciones quedan donde están en escritorio |
| Fuente Figtree desde Google Fonts | Se usa si está instalada; si no, Segoe UI o la del sistema |

## Se conserva aunque el diseño no lo muestre
- Menú: «QR de inscripción» y «Revisión de pagos».
- Listado: total de estudiantes, edades de cada categoría, marca «(manual)» y, en celular, tutor, celular y estado.
- Ficha: categoría corregida a mano, descuento, documento y correo del tutor, método de pago.

## Fuera de alcance
Cambios en `src/`, base de datos, rutas o permisos.

## Fallos anteriores vistos (no se corrigen aquí)
- **El docente ve el nombre y el celular del tutor principal en el listado**, contra la decisión «docente sin tutores». La prueba está en `test/ui.test.js` marcada como `todo`. Ver la pregunta 4.
- El docente ve el historial de cobros con enlaces a `/cobros/:id`, que le responde 403.
- El contador de comprobantes pendientes del menú solo aparece dentro de las pantallas de comprobantes.

## Preguntas abiertas
1. ¿Se añaden los archivos de la fuente Figtree a `public/`?
2. ¿Se quiere que las alergias queden ocultas hasta pulsar «Mostrar datos»? En una urgencia es un paso más.
3. ¿Alguna de las funciones omitidas se pide como función nueva?
4. ¿Se ocultan al docente las columnas de tutor y celular del listado? Es un cambio de permisos, no visual.
