'use strict';

// Rutas HTTP de comprobantes.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const billing = require('../src/services/billing');
const settings = require('../src/services/settings');
const comprobantes = require('../src/services/comprobantes');
const {
  PERIODO,
  ADMIN,
  SECRE,
  newDb,
  conDir,
  archivosEn,
  archivoJpg,
  archivoPng,
  archivoPdf,
  crearCobro,
  subir,
  estadoDe,
  estadoCobro,
  contar,
  datosAprobar,
  cliente,
  subida,
  montarApp,
  cerrar,
} = require('./ayudas-comprobantes');

test('C16: sin sesión no se entrega el archivo y la subida no se procesa', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const buffer = archivoJpg(2048);
  const { id } = subir(db, cobro, dir, { buffer });
  const { server, base } = await montarApp(db, dir);
  try {
    const anonimo = cliente(base);
    const archivo = await anonimo.req('GET', `/comprobantes/${id}/archivo`);
    assert.equal(archivo.status, 302);
    assert.equal(archivo.location, '/login');
    assert.ok(!archivo.buf.equals(buffer), 'no devuelve el archivo');

    const bandeja = await anonimo.req('GET', '/comprobantes');
    assert.equal(bandeja.location, '/login');

    const antes = contar(db, 'SELECT COUNT(*) AS n FROM comprobantes');
    const subidaAnonima = await anonimo.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ buffer: archivoJpg(), nombre: 'x.jpg' }) });
    assert.equal(subidaAnonima.status, 302);
    assert.equal(subidaAnonima.location, '/login');
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), antes);
    assert.equal(archivosEn(dir).length, 1, 'no se escribió ningún archivo nuevo');
  } finally {
    cerrar(server);
  }
}));

test('C17: el docente recibe acceso denegado en la bandeja, el archivo, la subida y la aprobación', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { id } = subir(db, cobro, dir);
  const { server, base } = await montarApp(db, dir);
  try {
    const docente = cliente(base);
    await docente.entrar('docente');
    const t = await docente.token('/estudiantes');

    assert.equal((await docente.req('GET', '/comprobantes')).status, 403);
    assert.equal((await docente.req('GET', `/comprobantes/${id}`)).status, 403);
    const archivo = await docente.req('GET', `/comprobantes/${id}/archivo`);
    assert.equal(archivo.status, 403);
    assert.equal(archivo.headers.get('content-type')?.startsWith('image/'), false);

    const up = await docente.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ csrf: t, buffer: archivoJpg(), nombre: 'x.jpg' }) });
    assert.equal(up.status, 403);
    const ap = await docente.req('POST', `/comprobantes/${id}/aprobar`, { form: { _csrf: t, monto: String(cobro.monto), nro_operacion: 'OP-D1' } });
    assert.equal(ap.status, 403);

    assert.equal(estadoDe(db, id), 'pendiente');
    assert.equal(estadoCobro(db, cobro.id).estado, 'pendiente');
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 1);

    // Admin y secretaría sí entran a la bandeja.
    for (const usuario of ['admin', 'secretaria']) {
      const c = cliente(base);
      await c.entrar(usuario);
      assert.equal((await c.req('GET', '/comprobantes')).status, 200, `${usuario} ve la bandeja`);
    }
  } finally {
    cerrar(server);
  }
}));

test('C18: la secretaria sube un PNG por HTTP, pide el archivo con cabeceras seguras y queda en auditoría', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/cobros/${cobro.id}`);
    const png = archivoPng(2048);
    const up = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, {
      multipart: subida({ csrf: t, buffer: png, nombre: 'transferencia-prueba.png', tipo: 'image/png' }),
    });
    assert.equal(up.status, 302);
    const m = (up.location || '').match(/^\/comprobantes\/(\d+)$/);
    assert.ok(m, `redirige al detalle del comprobante: ${up.location}`);
    const id = Number(m[1]);

    const ver = await sec.req('GET', `/comprobantes/${id}/archivo`);
    assert.equal(ver.status, 200);
    assert.equal(ver.headers.get('content-type'), 'image/png');
    assert.equal(ver.headers.get('x-content-type-options'), 'nosniff');
    assert.match(ver.headers.get('cache-control'), /no-store/);
    assert.match(ver.headers.get('content-security-policy') || '', /sandbox/);
    assert.ok(ver.buf.equals(png), 'entrega el mismo contenido que se subió');

    const desc = await sec.req('GET', `/comprobantes/${id}/archivo?descargar=1`);
    assert.equal(desc.status, 200);
    assert.match(desc.headers.get('content-disposition'), /^attachment/);

    const auditados = db.prepare("SELECT accion, usuario FROM auditoria WHERE accion IN ('subir_comprobante','ver_comprobante','descargar_comprobante') ORDER BY id").all();
    assert.deepEqual(auditados.map((r) => [r.accion, r.usuario]), [
      ['subir_comprobante', 'secretaria'],
      ['ver_comprobante', 'secretaria'],
      ['descargar_comprobante', 'secretaria'],
    ]);
  } finally {
    cerrar(server);
  }
}));

test('C19: el nombre original malicioso aparece escapado en el detalle y no se ejecuta', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/cobros/${cobro.id}`);
    const up = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, {
      multipart: subida({ csrf: t, buffer: archivoJpg(), nombre: '<script>alert(1)</script>.png' }),
    });
    assert.equal(up.status, 302);
    const detalle = await sec.req('GET', up.location);
    assert.equal(detalle.status, 200);
    assert.match(detalle.text, /&lt;script&gt;alert\(1\)&lt;\/script&gt;\.png/);
    assert.doesNotMatch(detalle.text, /<script>alert\(1\)<\/script>/);
  } finally {
    cerrar(server);
  }
}));

test('C6 por HTTP: la revisión de un archivo ya subido en otro cobro muestra el aviso de repetido', () => conDir(async (dir) => {
  const db = newDb();
  const cobroA = crearCobro(db, { nombres: 'Estudiante Uno', documento: '6001' });
  const cobroB = crearCobro(db, { nombres: 'Estudiante Dos', documento: '6002' });
  const buffer = archivoJpg(3000);
  subir(db, cobroA, dir, { buffer, nombre: 'mismo.jpg' });
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/cobros/${cobroB.id}`);
    const up = await sec.req('POST', `/cobros/${cobroB.id}/comprobantes`, { multipart: subida({ csrf: t, buffer, nombre: 'mismo.jpg' }) });
    assert.equal(up.status, 302);
    const revision = await sec.req('GET', up.location);
    assert.match(revision.text, /Archivo repetido/);
    assert.match(revision.text, /Estudiante Uno/);
  } finally {
    cerrar(server);
  }
}));

test('aprobar por HTTP: monto distinto da 422 y el cobro sigue pendiente; el monto correcto lo deja pagado', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { id } = subir(db, cobro, dir);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/comprobantes/${id}`);
    const mal = await sec.req('POST', `/comprobantes/${id}/aprobar`, { form: { _csrf: t, monto: String(cobro.monto + 1), nro_operacion: 'OP-H1' } });
    assert.equal(mal.status, 422);
    assert.match(mal.text, /debe ser igual al del cobro/);
    assert.equal(estadoCobro(db, cobro.id).estado, 'pendiente');

    const bien = await sec.req('POST', `/comprobantes/${id}/aprobar`, { form: { _csrf: t, monto: String(cobro.monto), nro_operacion: 'OP-H1' } });
    assert.equal(bien.status, 302);
    assert.equal(bien.location, `/cobros/${cobro.id}`);
    assert.equal(estadoCobro(db, cobro.id).metodo_pago, 'comprobante');
  } finally {
    cerrar(server);
  }
}));

test('C20: con modo comprobantes no hay QR ni aviso del banco; con modo qr vuelven a funcionar', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  const aviso = (body, headers = {}) => fetch(`${base}/api/pagos/notificacion`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const evento = { evento_id: 'BANCO-C20', referencia: cobro.referencia, monto: cobro.monto };
  try {
    const admin = cliente(base);
    await admin.entrar('admin');
    const t = await admin.token(`/cobros/${cobro.id}`);

    const detalle = await admin.req('GET', `/cobros/${cobro.id}`);
    assert.equal(detalle.status, 200);
    assert.doesNotMatch(detalle.text, /Generar QR/);
    assert.equal((await admin.req('POST', `/cobros/${cobro.id}/qr`, { form: { _csrf: t } })).status, 409);

    const r503 = await aviso(evento, { 'x-webhook-secret': 'webhook-test-secret' });
    assert.equal(r503.status, 503, 'el aviso del banco queda desactivado aunque exista WEBHOOK_SECRET');
    assert.equal(estadoCobro(db, cobro.id).estado, 'pendiente');

    // Se cambia a modo qr desde Configuración, como lo haría la dueña.
    const tConf = await admin.token('/configuracion');
    const cambio = await admin.req('POST', '/configuracion/general', {
      form: { _csrf: tConf, referencia_edad: 'registro', dia_vencimiento: '10', modo_pago: 'qr' },
    });
    assert.equal(cambio.status, 302);
    assert.match((await admin.req('GET', `/cobros/${cobro.id}`)).text, /Generar QR de pago/);
    assert.equal((await aviso(evento)).status, 401, 'con modo qr, sin secreto se rechaza');
    const ok = await aviso(evento, { 'x-webhook-secret': 'webhook-test-secret' });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).resultado, 'aplicado');
    assert.equal(estadoCobro(db, cobro.id).metodo_pago, 'qr');
  } finally {
    cerrar(server);
  }
}));

test('C21: un cobro pagado por comprobante cuenta en cobrado del reporte del periodo', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { id } = subir(db, cobro, dir);
  comprobantes.aprobarComprobante(db, id, datosAprobar(cobro), ADMIN);
  assert.equal(billing.reporte(db, PERIODO).resumen.cobrado, cobro.monto);
  assert.equal(billing.reporte(db, PERIODO).resumen.pagados, 1);

  const { server, base } = await montarApp(db, dir);
  try {
    const admin = cliente(base);
    await admin.entrar('admin');
    const r = await admin.req('GET', `/reportes?periodo=${PERIODO}`);
    assert.equal(r.status, 200);
    assert.match(r.text, new RegExp(`Cobrado</span><strong>Bs ${cobro.monto}</strong>`));
  } finally {
    cerrar(server);
  }
}));

test('el archivo está fuera de public/: una URL estática no lo devuelve', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const buffer = archivoPng(2048);
  const { id } = subir(db, cobro, dir, { buffer, nombre: 'pago.png', user: SECRE });
  const archivo = db.prepare('SELECT archivo FROM comprobantes WHERE id = ?').get(id).archivo;
  const { server, base } = await montarApp(db, dir);
  try {
    // Con sesión de secretaría: la ruta estática no lo encuentra (404), no es que lo oculte el login.
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const estatico = await sec.req('GET', `/static/${archivo}`);
    assert.equal(estatico.status, 404);
    assert.ok(!estatico.buf.equals(buffer));
  } finally {
    cerrar(server);
  }
}));

test('datos para pagar: el texto no incluye el nombre del estudiante; sin datos, avisa solo al admin', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db, { nombres: 'Estudiante Prueba Uno' });
  const { server, base } = await montarApp(db, dir);
  try {
    const admin = cliente(base);
    await admin.entrar('admin');
    const sec = cliente(base);
    await sec.entrar('secretaria');

    const pagina = await admin.req('GET', `/cobros/${cobro.id}`);
    assert.match(pagina.text, /Falta configurar los datos de pago/);
    assert.doesNotMatch((await sec.req('GET', `/cobros/${cobro.id}`)).text, /Falta configurar los datos de pago/);

    const texto = (html) => html.match(/<textarea id="texto-pago"[^>]*>([\s\S]*?)<\/textarea>/)[1];
    const compartido = texto(pagina.text);
    assert.match(compartido, new RegExp(cobro.referencia));
    assert.match(compartido, new RegExp(`Bs ${cobro.monto}`));
    assert.match(compartido, new RegExp(`Vence: ${cobro.vencimiento}`));
    assert.doesNotMatch(compartido, /Estudiante Prueba Uno/);

    const t = await admin.token('/configuracion');
    await admin.req('POST', '/configuracion/general', {
      form: { _csrf: t, referencia_edad: 'registro', dia_vencimiento: '10', datos_pago: 'Banco Prueba\nCuenta ficticia 000' },
    });
    const conDatos = await admin.req('GET', `/cobros/${cobro.id}`);
    assert.match(conDatos.text, /Banco Prueba/);
    assert.doesNotMatch(conDatos.text, /Falta configurar los datos de pago/);
  } finally {
    cerrar(server);
  }
}));

test('la secretaría no puede cambiar la configuración de pagos (403) y el modo sigue igual', () => conDir(async (dir) => {
  const db = newDb();
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token('/estudiantes');
    const r = await sec.req('POST', '/configuracion/general', {
      form: { _csrf: t, referencia_edad: 'registro', dia_vencimiento: '10', modo_pago: 'qr' },
    });
    assert.equal(r.status, 403);
    assert.equal(settings.modoPago(db), 'comprobantes');
  } finally {
    cerrar(server);
  }
}));

test('tope por HTTP: el 11.º comprobante da 422 con el mensaje en español', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  for (let i = 0; i < 10; i += 1) subir(db, cobro, dir, { nombre: `p${i}.jpg`, buffer: archivoJpg(1024 + i) });
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/cobros/${cobro.id}`);
    const r = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ csrf: t, buffer: archivoJpg(2048), nombre: 'once.jpg' }) });
    assert.equal(r.status, 422);
    assert.match(r.text, /Este cobro ya tiene demasiados comprobantes pendientes/);
    assert.equal(archivosEn(dir).length, 10);
  } finally {
    cerrar(server);
  }
}));

test('PDF válido por HTTP: se entrega como application/pdf, con nosniff y no-store', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const pdf = archivoPdf(3000);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/cobros/${cobro.id}`);
    const up = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ csrf: t, buffer: pdf, nombre: 'recibo.pdf', tipo: 'application/pdf' }) });
    assert.equal(up.status, 302);
    const id = Number(up.location.match(/(\d+)$/)[1]);
    const r = await sec.req('GET', `/comprobantes/${id}/archivo`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/pdf');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.headers.get('cache-control'), /no-store/);
    assert.ok(r.buf.equals(pdf));
  } finally {
    cerrar(server);
  }
}));

test('IDs no válidos en las rutas de comprobantes dan 404', () => conDir(async (dir) => {
  const db = newDb();
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    for (const ruta of ['/comprobantes/abc', '/comprobantes/-1', '/comprobantes/0', '/comprobantes/abc/archivo']) {
      const r = await sec.req('GET', ruta);
      assert.equal(r.status, 404, ruta);
    }
  } finally {
    cerrar(server);
  }
}));

test('HTTP: rechazar sin motivo da 422; con motivo da 302 y el archivo sigue en disco', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const buffer = archivoJpg(2048);
  const { id } = subir(db, cobro, dir, { buffer });
  const archivo = db.prepare('SELECT archivo FROM comprobantes WHERE id = ?').get(id).archivo;
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/comprobantes/${id}`);
    const vacio = await sec.req('POST', `/comprobantes/${id}/rechazar`, { form: { _csrf: t, motivo: '   ' } });
    assert.equal(vacio.status, 422);
    assert.equal(estadoDe(db, id), 'pendiente');
    const ok = await sec.req('POST', `/comprobantes/${id}/rechazar`, { form: { _csrf: t, motivo: 'Falta la referencia' } });
    assert.equal(ok.status, 302);
    assert.equal(ok.location, '/comprobantes');
    assert.equal(estadoDe(db, id), 'rechazado');
    assert.ok(fs.readFileSync(path.join(dir, archivo)).equals(buffer), 'el archivo rechazado sigue en disco');
  } finally {
    cerrar(server);
  }
}));

test('HTTP: aprobar con fecha de pago inválida da 422 y el cobro sigue pendiente', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { id } = subir(db, cobro, dir);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/comprobantes/${id}`);
    const r = await sec.req('POST', `/comprobantes/${id}/aprobar`, { form: { _csrf: t, monto: String(cobro.monto), nro_operacion: 'OP-F1', fecha_pago: '2026-02-30' } });
    assert.equal(r.status, 422);
    assert.match(r.text, /Fecha no válida/);
    assert.equal(estadoCobro(db, cobro.id).estado, 'pendiente');
  } finally {
    cerrar(server);
  }
}));

test('HTTP: aprobar uno con dos pendientes deja el otro rechazado con el motivo automático', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const uno = subir(db, cobro, dir, { nombre: 'uno.jpg' });
  const dos = subir(db, cobro, dir, { nombre: 'dos.jpg', buffer: archivoPng() });
  const { server, base } = await montarApp(db, dir);
  try {
    const admin = cliente(base);
    await admin.entrar('admin');
    const t = await admin.token(`/comprobantes/${uno.id}`);
    const r = await admin.req('POST', `/comprobantes/${uno.id}/aprobar`, { form: { _csrf: t, monto: String(cobro.monto), nro_operacion: 'OP-AUTO-1' } });
    assert.equal(r.status, 302);
    const detalle = await admin.req('GET', `/comprobantes/${dos.id}`);
    assert.equal(detalle.status, 200);
    assert.match(detalle.text, /El cobro ya fue pagado/);
    assert.equal(estadoDe(db, dos.id), 'rechazado');
  } finally {
    cerrar(server);
  }
}));
