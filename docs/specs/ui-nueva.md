# UI nueva

Aplicar a las vistas EJS el diseño de `docs/diseno/ui-nueva/`. Es un cambio visual: no cambia rutas, datos ni permisos.

## Fases
- **Fase 1 (hecha, fusionada en `develop` con el PR #6):** `public/styles.css`, `views/partials/` (menú y campo), `views/estudiantes.ejs` y `views/estudiante_detalle.ejs`.
- **Fase 2 (hecha, pendiente de revisión de la dueña):** las demás vistas de `views/` (cobros, comprobantes, revisión de pagos, tutores, inscripciones, enlaces y su QR, reportes, configuración, auditoría, acceso, error y registro público) y `public/styles.css`.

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

## Criterios de aceptación (fase 2)
- Cada pantalla muestra los mismos datos y ofrece las mismas acciones que antes a cada rol.
- Cada pantalla con sesión marca su sección en el menú.
- Los formularios conservan `_csrf`, sus `name`, `action` y confirmaciones; la subida de comprobantes sigue siendo `multipart`; el registro público conserva el campo trampa.
- A 360 y 1280 px ninguna pantalla se desplaza en horizontal.
- Al imprimir el QR de inscripción salen solo la marca, el título, el código, la explicación y el enlace.
- `npm test` en verde.

## Cambios de presentación
- «Solicitudes» se llama «Inscripciones», en el menú y como título de la página.
- Las alergias o condición médica quedan ocultas hasta pulsar «Mostrar datos».
- En la ficha, «Volver al listado» pasa a ser la ruta «Estudiantes › nombre»; «Editar» es «Editar datos»; «Vincular» es «Guardar tutor»; «Cobros recientes» es «Historial de cobros».
- En listado y ficha las fechas se muestran como dd/mm/aaaa y los meses con nombre.
- El historial trae como máximo 12 cobros; cuando llega a 12 lo dice.
- El contorno de foco sobre fondo claro es más oscuro (#34548f) que el del diseño, para que se vea; en el menú azul se usa el del diseño.
- Fase 2: los botones «Volver» pasan a ser rutas («Cobros › nombre»).
- Fase 2: «Comprobantes» y «Revisión de pagos» comparten título y pestañas; «Solicitudes» y «Enlaces de inscripción» también.
- Fase 2: en Cobros, el selector de estado pasa a pestañas y se muestran tres cifras (Cobrado, Por cobrar y Total del mes, que es la suma de las dos).
- Fase 2: cambia el orden de las columnas en comprobantes, tutores, solicitudes y enlaces; la tabla de revisión de pagos pasa a tarjetas.
- Fase 2: el botón de generar dice el mes que va a generar («Generar cobros de noviembre»): usa el mes cargado, no el que esté elegido en el selector sin pulsar «Ver».
- Fase 2: las fechas de cobros, comprobantes, reportes y enlaces se muestran como dd/mm/aaaa. El texto para WhatsApp sigue en aaaa-mm-dd porque lo arma `src/`.
- Fase 2: en la página de error, el botón «Ir a Estudiantes» solo aparece con sesión.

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

### Fase 2
| En la maqueta | Motivo |
|---|---|
| Confirmación al generar los cobros y al marcar un aviso como revisado | El formulario de generar no la tiene y «Marcar como revisado» no existe |
| Buscadores y cantidad en cada pestaña de cobros y comprobantes | El sistema no filtra ni cuenta por ahí |
| Columna «Responsable de pago» y cifras «por revisar» y «estudiantes activos» | La vista no recibe esos datos |
| Paginación, filtros de auditoría | No existen |
| «Anular cobro» | No existe (ver spec cobros, pregunta 1) |
| Tabla que compara el comprobante con el cobro | El sistema no extrae datos del archivo |
| «Aprobar» y «Rechazar» en la cabecera con ventana de confirmación | Sin JavaScript nuevo; quedan los dos formularios |
| «Marcar como revisado» y «Ver cobro» en revisión de pagos | No existen |
| Lista de estudiantes a cargo en el formulario del tutor | La vista no la recibe |
| Categoría calculada mientras se escribe y lista de parentescos | Necesitan JavaScript o datos nuevos |
| Datos médicos «restringidos» en la solicitud | Se dejan visibles: quien revisa los necesita y la pantalla ya exige permiso |
| «Desactivar» y «Descargar» en la página del QR | La desactivación está en la lista de enlaces; la descarga no existe |
| Exportar reportes y gráficos de barras | No existen |
| «Mostrar contraseña» e «Ingresar con otra cuenta» | No existen |
| El año en «Inscripción 2027» | El sistema no tiene gestión o año de inscripción |
| Estado «Por revisar» en cobros | El cobro no tiene ese estado |
| Cobro: «Responsable de pago», «Registrar pago» en ventana, «Descargar QR», panel «Pago registrado» y enlace al estudiante en la ruta | Datos o acciones que la vista no tiene |
| Comprobantes: pestañas por estado, columnas «Subido por» y «Estado» | La bandeja solo trae los pendientes |
| Comprobante: categoría, aviso de pago después del vencimiento | La vista no lo calcula ni lo muestra hoy |
| Revisión de pagos: frase con nombre y monto del cobro, etiquetas legibles del resultado | La vista recibe el código del resultado |
| Solicitudes: buscador, pestaña «Todos» y cantidades, columnas de tutor, celular y estado | No existen |
| Solicitud: posibles duplicados, «Recibida» y «Enlace», «Responsable de pago» | La vista no los recibe |
| Enlaces y QR: fecha «Vence el» al crear, estado en la página del QR, «Ver el formulario», vigencia en el cartel impreso | Se crea por días de vigencia; lo demás no existe |
| Registro público: banda de cabecera, texto de edades, icono en la página de gracias | Sin imágenes ni textos nuevos |
| Acceso: panel lateral azul | Se deja la tarjeta centrada |
| Tutores: nombres de los estudiantes a cargo, paginación | La lista solo recibe la cantidad |
| Reportes: columna «Atraso», total de activos | La vista no los recibe |
| Configuración: periodo y descuentos, titular y banco por separado | No existen esos ajustes |
| Auditoría: nombres legibles en «Registro» | La vista recibe el código |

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
- En Reportes, la columna «Edades» muestra el código de la categoría y no el rango de edades.
- La secretaría no puede corregir la categoría (el permiso `estudiantes.categoria` es solo de admin), aunque el HANDOFF y la decisión N2 dicen que sí.
- En pantallas medianas y en el orden del teclado en celular, la columna lateral de la ficha del cobro va antes que el detalle. Con `modo_pago = qr`, en celular el QR queda abajo.

## Preguntas abiertas
1. ¿Se añaden los archivos de la fuente Figtree a `public/`?
2. ¿Se quiere que las alergias queden ocultas hasta pulsar «Mostrar datos»? En una urgencia es un paso más.
3. ¿Alguna de las funciones omitidas se pide como función nueva?
4. ¿Se ocultan al docente las columnas de tutor y celular del listado? Es un cambio de permisos, no visual.
