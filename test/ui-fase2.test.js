'use strict';

// Pruebas de la fase 2 del rediseño (cobros, comprobantes, solicitudes, enlaces, configuración y
// pantallas sueltas). Comprueban lo que no puede romperse con un cambio visual: formularios con _csrf,
// action y name; confirmaciones; permisos por rol; campo trampa; texto de WhatsApp; pestañas y estados.
// Base en memoria, carpeta temporal para los comprobantes y datos inventados.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../src/db');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/auth');
const students = require('../src/services/students');
const billing = require('../src/services/billing');
const payments = require('../src/services/payments');
const comprobantes = require('../src/services/comprobantes');
const registro = require('../src/services/registro');
const { setConfig, getConfig } = require('../src/services/settings');

const PASS = 'clave-ficticia-fase2-1';
const PERIODO = '2026-05';
const ADMIN = { id: 1, username: 'admin', rol: 'admin' };
const SECRE = { id: 2, username: 'secre', rol: 'secretaria' };
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(1020, 0x11)]);
const CONFIG = {
  sessionSecret: 'test-secret',
  secureCookies: false,
  webhookSecret: 'webhook-test-secret',
  qrProvider: 'mock',
  bisa: { apiUrl: '', apiKey: '' },
  loginMaxAttempts: 5,
  loginLockMinutes: 15,
};

function birthForAge(age) {
  const t = new Date();
  return `${t.getFullYear() - age}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

let secuencia = 0;
const celularNuevo = () => `71${String((secuencia += 1)).padStart(6, '0')}`;

// Cliente mínimo con cookies y token CSRF. `multipart` envía un formulario con un archivo.
function client(base) {
  let cookie = '';
  const req = async (method, pathname, { form, multipart } = {}) => {
    const headers = { cookie };
    let body;
    if (multipart) {
      body = new FormData();
      for (const [k, v] of Object.entries(multipart.campos || {})) body.append(k, v);
      body.append('archivo', new Blob([multipart.buffer], { type: multipart.type || 'image/jpeg' }), multipart.nombre);
    } else if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(form).toString();
    }
    const res = await fetch(base + pathname, { method, headers, body, redirect: 'manual' });
    const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (setCookie.length) cookie = setCookie[0].split(';')[0];
    const text = await res.text();
    return { status: res.status, location: res.headers.get('location'), text };
  };
  const csrf = (html) => {
    const m = html.match(/name="_csrf" value="([^"]+)"/);
    return m ? m[1] : null;
  };
  return { req, csrf };
}

async function sesionDe(base, username) {
  const c = client(base);
  const token = c.csrf((await c.req('GET', '/login')).text);
  const r = await c.req('POST', '/login', { form: { username, password: PASS, _csrf: token } });
  assert.equal(r.status, 302, `inicia sesión ${username}`);
  return c;
}

// Base temporal (usuarios admin, secretaria y docente) y carpeta temporal para comprobantes.
async function iniciar() {
  const db = openDatabase(':memory:');
  for (const [username, rol] of [['admin', 'admin'], ['secre', 'secretaria'], ['docente', 'docente']]) {
    db.prepare('INSERT INTO usuarios (username, nombre, password_hash, rol, created_at) VALUES (?,?,?,?,?)')
      .run(username, `Usuario ${rol} ficticio`, hashPassword(PASS), rol, '2026-01-01');
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-fase2-'));
  const server = createApp({ db, config: { ...CONFIG, comprobantesDir: dir } }).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    db, dir, base,
    sesion: (u) => sesionDe(base, u),
    cerrar: () => {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function alumno(db, nombres, datos = {}, tutorNombre = 'Tutora Ficticia Fase Dos') {
  return students.createStudent(db, {
    nombres, fecha_nacimiento: birthForAge(9), contacto_emergencia_nombre: 'Contacto Ficticio',
    contacto_emergencia_celular: '70000010', consentimiento: 'on', ...datos,
  }, { nombre: tutorNombre, celular: celularNuevo(), parentesco: 'madre' }, ADMIN);
}

function cobroDe(db, estudianteId) {
  return db.prepare('SELECT * FROM cobros WHERE estudiante_id = ? AND periodo = ?').get(estudianteId, PERIODO);
}

function solicitudPublica(overrides = {}) {
  return {
    nombres: 'Solicitante Ficticio', fecha_nacimiento: birthForAge(9), contacto_emergencia_nombre: 'Contacto Ficticio',
    contacto_emergencia_celular: '70000020', consentimiento: 'on',
    t_nombre: 'Tutora Ficticia Solicitud', t_celular: celularNuevo(), t_parentesco: 'madre', ...overrides,
  };
}

// Escenario con un cobro pendiente, un comprobante pendiente, un enlace vigente y una solicitud pendiente.
function escenario(db, dir) {
  const estudiante = alumno(db, 'Alumno Ficticio Escenario');
  billing.generarCobros(db, PERIODO, ADMIN);
  const cobro = cobroDe(db, estudiante);
  const comprobante = comprobantes.subirComprobante(db, {
    cobroId: cobro.id, archivo: { buffer: JPG, originalname: 'recibo-ficticio.jpg' }, user: SECRE, dir,
  });
  const eid = registro.crearEnlace(db, { etiqueta: 'Enlace Ficticio Escenario', dias: 30 }, ADMIN);
  const token = db.prepare('SELECT token FROM enlaces_registro WHERE id = ?').get(eid).token;
  const sid = registro.enviarSolicitud(db, token, solicitudPublica());
  const tutorId = db.prepare('SELECT id FROM tutores ORDER BY id LIMIT 1').get().id;
  return { estudiante, cobro, cobroId: cobro.id, cm: comprobante.id, eid, token, sid, tutorId };
}

// Bloque HTML del formulario cuyo action es exactamente `action`.
function formDe(html, action) {
  const i = html.indexOf(`action="${action}"`);
  assert.ok(i >= 0, `hay un formulario con action ${action}`);
  const inicio = html.lastIndexOf('<form', i);
  return html.slice(inicio, html.indexOf('</form>', i) + '</form>'.length);
}

function tieneNames(bloque, nombres, contexto) {
  for (const n of nombres) assert.ok(bloque.includes(`name="${n}"`), `${contexto} tiene el campo ${n}`);
}

// Pestañas (enlaces con class y href) dentro de la <nav> con el aria-label indicado.
function pestanas(html, ariaLabel) {
  const nav = html.match(new RegExp(`<nav class="[^"]*" aria-label="${ariaLabel}">([\\s\\S]*?)</nav>`));
  assert.ok(nav, `hay una navegación ${ariaLabel}`);
  return [...nav[1].matchAll(/<a class="([^"]*)"[^>]*href="([^"]*)">([^<]*)<\/a>/g)]
    .map((m) => ({ activa: m[1].includes('activa'), href: m[2].replace(/&amp;/g, '&'), texto: m[3] }));
}

// Respuesta de una pantalla que debe renderizar bien: estado esperado y sin «undefined» ni «NaN».
function sinFallos(r, estado = 200, contexto = '') {
  assert.equal(r.status, estado, `${contexto} responde ${estado}`);
  assert.doesNotMatch(r.text, /\bundefined\b|\bNaN\b/, `${contexto} no muestra undefined ni NaN`);
}

function archivosEn(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(p);
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

// ---------- Formularios: action, name, _csrf y multipart ----------

test('formularios de la fase 2: cada POST conserva action, name de sus campos y _csrf', async () => {
  const s = await iniciar();
  try {
    const ids = escenario(s.db, s.dir);
    const c = await s.sesion('admin');
    const tutor = s.db.prepare('SELECT id FROM tutores WHERE id = ?').get(ids.tutorId).id;

    // Cobros: generar (periodo) y registrar en efectivo; subida multipart con archivo.
    let html = (await c.req('GET', `/cobros?periodo=${PERIODO}`)).text;
    tieneNames(formDe(html, '/cobros/generar'), ['periodo', '_csrf'], 'generar cobros');
    assert.match(formDe(html, '/cobros/generar'), /method="post"/);

    html = (await c.req('GET', `/cobros/${ids.cobroId}`)).text;
    const efectivo = formDe(html, `/cobros/${ids.cobroId}/efectivo`);
    assert.match(efectivo, /method="post"/);
    tieneNames(efectivo, ['_csrf'], 'pago en efectivo');
    const subida = formDe(html, `/cobros/${ids.cobroId}/comprobantes`);
    assert.match(subida, /enctype="multipart\/form-data"/, 'la subida es multipart/form-data');
    assert.match(subida, /accept="image\/jpeg,image\/png,application\/pdf"/);
    tieneNames(subida, ['archivo', '_csrf'], 'subida de comprobante');

    // Comprobante: aprobar (monto, fecha, operación, nota) y rechazar (motivo).
    html = (await c.req('GET', `/comprobantes/${ids.cm}`)).text;
    tieneNames(formDe(html, `/comprobantes/${ids.cm}/aprobar`), ['monto', 'fecha_pago', 'nro_operacion', 'nota', '_csrf'], 'aprobar comprobante');
    tieneNames(formDe(html, `/comprobantes/${ids.cm}/rechazar`), ['motivo', '_csrf'], 'rechazar comprobante');

    // Solicitud: aprobar (categoría solo para admin) y rechazar (motivo).
    html = (await c.req('GET', `/solicitudes/${ids.sid}`)).text;
    tieneNames(formDe(html, `/solicitudes/${ids.sid}/aprobar`), ['categoria_codigo', '_csrf'], 'aprobar solicitud (admin)');
    tieneNames(formDe(html, `/solicitudes/${ids.sid}/rechazar`), ['motivo', '_csrf'], 'rechazar solicitud');

    // Enlaces: crear (etiqueta, dias) y desactivar.
    html = (await c.req('GET', '/enlaces')).text;
    tieneNames(formDe(html, '/enlaces'), ['etiqueta', 'dias', '_csrf'], 'crear enlace');
    tieneNames(formDe(html, `/enlaces/${ids.eid}/desactivar`), ['_csrf'], 'desactivar enlace');

    // Configuración: categorías (edad_min, edad_max, monto_base), general y recalcular.
    html = (await c.req('GET', '/configuracion')).text;
    tieneNames(formDe(html, '/configuracion/categorias/ODI%202'), ['edad_min', 'edad_max', 'monto_base', '_csrf'], 'categoría ODI 2');
    tieneNames(formDe(html, '/configuracion/general'), ['referencia_edad', 'dia_vencimiento', 'modo_pago', 'datos_pago', '_csrf'], 'configuración general');
    tieneNames(formDe(html, '/configuracion/recalcular'), ['_csrf'], 'recalcular');

    // Tutores: alta y edición (mismos campos).
    html = (await c.req('GET', '/tutores/nuevo')).text;
    tieneNames(formDe(html, '/tutores'), ['nombre', 'documento', 'celular', 'correo', '_csrf'], 'alta de tutor');
    html = (await c.req('GET', `/tutores/${tutor}/editar`)).text;
    tieneNames(formDe(html, `/tutores/${tutor}`), ['nombre', 'documento', 'celular', 'correo', '_csrf'], 'edición de tutor');

    // Alta de estudiante: campos del alumno, del tutor y la categoría (solo admin).
    html = (await c.req('GET', '/estudiantes/nuevo')).text;
    tieneNames(formDe(html, '/estudiantes'), [
      'nombres', 'fecha_nacimiento', 'documento', 'colegio_curso', 'nivel_ingles', 'descuento_pct',
      'alergias_medicas', 'contacto_emergencia_nombre', 'contacto_emergencia_celular', 'consentimiento',
      't_nombre', 't_documento', 't_celular', 't_correo', 't_parentesco', 't_responsable', 'categoria_codigo', '_csrf',
    ], 'alta de estudiante');
  } finally {
    s.cerrar();
  }
});

test('formularios públicos: login y registro conservan action, campos, _csrf y el campo trampa', async () => {
  const s = await iniciar();
  try {
    const ids = escenario(s.db, s.dir);
    const anonimo = client(s.base);
    let html = (await anonimo.req('GET', '/login')).text;
    tieneNames(formDe(html, '/login'), ['username', 'password', '_csrf'], 'inicio de sesión');

    html = (await anonimo.req('GET', `/registro/${ids.token}`)).text;
    const form = formDe(html, `/registro/${ids.token}`);
    tieneNames(form, ['nombres', 'fecha_nacimiento', 'documento', 'colegio_curso', 'nivel_ingles', 'alergias_medicas',
      't_nombre', 't_parentesco', 't_celular', 't_correo', 't_documento', 'contacto_emergencia_nombre',
      'contacto_emergencia_celular', 'consentimiento', '_csrf'], 'formulario público');
    assert.match(form, /method="post"/);
  } finally {
    s.cerrar();
  }
});

test('todos los formularios POST de las pantallas de la fase 2 llevan _csrf', async () => {
  const s = await iniciar();
  try {
    const ids = escenario(s.db, s.dir);
    const c = await s.sesion('admin');
    const pantallas = [
      `/cobros?periodo=${PERIODO}`, `/cobros/${ids.cobroId}`, `/comprobantes`, `/comprobantes/${ids.cm}`,
      '/pagos/revision', '/solicitudes', `/solicitudes/${ids.sid}`, '/enlaces', `/enlaces/${ids.eid}/qr`,
      '/configuracion', '/tutores', '/tutores/nuevo', '/estudiantes/nuevo', '/reportes', '/auditoria',
    ];
    for (const p of pantallas) {
      const r = await c.req('GET', p);
      sinFallos(r, 200, p);
      const posts = r.text.match(/<form[^>]*method="post"[\s\S]*?<\/form>/g) || [];
      assert.ok(posts.length >= 1, `${p} tiene formularios POST`);
      for (const f of posts) assert.ok(f.includes('name="_csrf"'), `${p}: un POST sin _csrf: ${f.slice(0, 120)}`);
    }
  } finally {
    s.cerrar();
  }
});

// ---------- CSRF: sin token no cambia nada ----------

test('sin _csrf, los POST de la fase 2 responden 403 y no cambian ningún dato', async () => {
  const s = await iniciar();
  try {
    const ids = escenario(s.db, s.dir);
    const c = await s.sesion('admin');
    const antesArchivos = archivosEn(s.dir).length;
    const casos = [
      ['/cobros/generar', { periodo: '2026-06' }],
      [`/cobros/${ids.cobroId}/efectivo`, {}],
      [`/comprobantes/${ids.cm}/aprobar`, { monto: String(ids.cobro.monto), nro_operacion: 'OP-SIN-TOKEN', fecha_pago: '2026-05-09' }],
      [`/comprobantes/${ids.cm}/rechazar`, { motivo: 'Sin token' }],
      [`/solicitudes/${ids.sid}/aprobar`, {}],
      [`/solicitudes/${ids.sid}/rechazar`, { motivo: 'Sin token' }],
      ['/enlaces', { etiqueta: 'Enlace sin token', dias: '30' }],
      [`/enlaces/${ids.eid}/desactivar`, {}],
      ['/configuracion/recalcular', {}],
      ['/configuracion/general', { referencia_edad: 'registro', dia_vencimiento: '5', modo_pago: 'qr', datos_pago: '' }],
      ['/tutores', { nombre: 'Tutora Sin Token', celular: '71999901' }],
      ['/estudiantes', { nombres: 'Alumno Sin Token', fecha_nacimiento: birthForAge(9) }],
    ];
    for (const [p, form] of casos) {
      const r = await c.req('POST', p, { form });
      assert.equal(r.status, 403, `POST ${p} sin _csrf responde 403`);
    }
    const subida = await c.req('POST', `/cobros/${ids.cobroId}/comprobantes`, { multipart: { campos: {}, buffer: JPG, nombre: 'sin-token.jpg' } });
    assert.equal(subida.status, 403, 'la subida sin _csrf responde 403');

    // Nada cambió: cobro pendiente, comprobante pendiente, solicitud pendiente, enlace activo, configuración intacta.
    assert.equal(s.db.prepare('SELECT estado FROM cobros WHERE id = ?').get(ids.cobroId).estado, 'pendiente');
    assert.equal(s.db.prepare('SELECT estado FROM comprobantes WHERE id = ?').get(ids.cm).estado, 'pendiente');
    assert.equal(s.db.prepare('SELECT estado FROM solicitudes_registro WHERE id = ?').get(ids.sid).estado, 'pendiente');
    assert.equal(s.db.prepare('SELECT activo FROM enlaces_registro WHERE id = ?').get(ids.eid).activo, 1);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM cobros WHERE periodo = ?').get('2026-06').n, 0);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM enlaces_registro').get().n, 1);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM tutores WHERE nombre = ?').get('Tutora Sin Token').n, 0);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM estudiantes WHERE nombres = ?').get('Alumno Sin Token').n, 0);
    assert.equal(getConfig(s.db, 'modo_pago'), 'comprobantes');
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM comprobantes').get().n, 1, 'la subida sin token no crea comprobante');
    assert.equal(archivosEn(s.dir).length, antesArchivos, 'la subida sin token no escribe archivo en disco');
  } finally {
    s.cerrar();
  }
});

test('subida de comprobantes: multipart de punta a punta, tipo no permitido y tamaño máximo', async () => {
  const s = await iniciar();
  try {
    const { db } = s;
    const estudiante = alumno(db, 'Alumno Ficticio Subida');
    billing.generarCobros(db, PERIODO, ADMIN);
    const cobro = cobroDe(db, estudiante);
    const c = await s.sesion('secre');
    const html = (await c.req('GET', `/cobros/${cobro.id}`)).text;
    const token = c.csrf(html);
    assert.match(formDe(html, `/cobros/${cobro.id}/comprobantes`), /enctype="multipart\/form-data"/);

    // Un JPG válido: 302 a la ficha del comprobante, queda pendiente y el cobro sigue pendiente.
    let r = await c.req('POST', `/cobros/${cobro.id}/comprobantes`, {
      multipart: { campos: { _csrf: token }, buffer: JPG, nombre: 'transferencia-ficticia.jpg' },
    });
    assert.equal(r.status, 302);
    const cm = db.prepare('SELECT * FROM comprobantes WHERE cobro_id = ?').get(cobro.id);
    assert.equal(r.location, `/comprobantes/${cm.id}`);
    assert.equal(cm.estado, 'pendiente');
    assert.equal(db.prepare('SELECT estado FROM cobros WHERE id = ?').get(cobro.id).estado, 'pendiente');

    // Un archivo que no es JPG, PNG ni PDF (aunque se llame .jpg): 422 con el mensaje junto al campo.
    r = await c.req('POST', `/cobros/${cobro.id}/comprobantes`, {
      multipart: { campos: { _csrf: token }, buffer: Buffer.from('MZ-ejecutable-ficticio'), nombre: 'falso.jpg' },
    });
    sinFallos(r, 422, 'subida de tipo no permitido');
    assert.match(r.text, /Tipo de archivo/);
    assert.match(campo(r.text, 'archivo'), /con-error/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM comprobantes WHERE cobro_id = ?').get(cobro.id).n, 1);

    // Más de 5 MB: 422 con el límite, sin guardar nada.
    const grande = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(6 * 1024 * 1024, 0x11)]);
    r = await c.req('POST', `/cobros/${cobro.id}/comprobantes`, {
      multipart: { campos: { _csrf: token }, buffer: grande, nombre: 'enorme-ficticio.jpg' },
    });
    sinFallos(r, 422, 'subida de más de 5 MB');
    assert.match(r.text, /5 MB/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM comprobantes WHERE cobro_id = ?').get(cobro.id).n, 1);
  } finally {
    s.cerrar();
  }
});

// ---------- Confirmaciones ----------

test('confirmaciones: pago en efectivo, aprobar comprobante, aprobar inscripción y recalcular siguen en su formulario', async () => {
  const s = await iniciar();
  try {
    const ids = escenario(s.db, s.dir);
    const c = await s.sesion('admin');

    let html = (await c.req('GET', `/cobros/${ids.cobroId}`)).text;
    assert.ok(formDe(html, `/cobros/${ids.cobroId}/efectivo`).includes(
      `onsubmit="return confirm('¿Registrar el pago en efectivo de Bs ${ids.cobro.monto}?')"`), 'pago en efectivo pide confirmación con el monto');

    html = (await c.req('GET', `/comprobantes/${ids.cm}`)).text;
    assert.ok(formDe(html, `/comprobantes/${ids.cm}/aprobar`).includes(
      `onsubmit="return confirm('¿Aprobar este comprobante y marcar el cobro como pagado?')"`), 'aprobar comprobante pide confirmación');

    html = (await c.req('GET', `/solicitudes/${ids.sid}`)).text;
    assert.ok(formDe(html, `/solicitudes/${ids.sid}/aprobar`).includes(
      `onsubmit="return confirm('¿Aprobar esta inscripción y crear el estudiante?')"`), 'aprobar inscripción pide confirmación');

    html = (await c.req('GET', '/configuracion')).text;
    assert.ok(formDe(html, '/configuracion/recalcular').includes(
      `onsubmit="return confirm('¿Recalcular las categorías automáticas de todos los estudiantes?')"`), 'recalcular pide confirmación');
  } finally {
    s.cerrar();
  }
});

// ---------- Permisos por rol ----------

test('permisos por rol: admin y secretaria abren las pantallas de la fase 2; el docente recibe 403 en todas', async () => {
  const s = await iniciar();
  try {
    const ids = escenario(s.db, s.dir);
    const pantallas = [
      '/cobros', `/cobros/${ids.cobroId}`, '/comprobantes', `/comprobantes/${ids.cm}`, '/pagos/revision',
      '/solicitudes', `/solicitudes/${ids.sid}`, '/enlaces', `/enlaces/${ids.eid}/qr`, '/reportes',
      '/tutores', '/tutores/nuevo', '/estudiantes/nuevo',
    ];
    const admin = await s.sesion('admin');
    const secre = await s.sesion('secre');
    const docente = await s.sesion('docente');
    for (const p of pantallas) {
      assert.equal((await admin.req('GET', p)).status, 200, `admin abre ${p}`);
      assert.equal((await secre.req('GET', p)).status, 200, `secretaria abre ${p}`);
      assert.equal((await docente.req('GET', p)).status, 403, `docente no abre ${p}`);
    }
    for (const p of ['/configuracion', '/auditoria']) {
      assert.equal((await admin.req('GET', p)).status, 200, `admin abre ${p}`);
      assert.equal((await secre.req('GET', p)).status, 403, `secretaria no abre ${p}`);
      assert.equal((await docente.req('GET', p)).status, 403, `docente no abre ${p}`);
    }
    assert.equal((await docente.req('GET', '/estudiantes')).status, 200, 'control: el docente sí consulta estudiantes');
  } finally {
    s.cerrar();
  }
});

test('can(...): la secretaria no ve la configuración ni la corrección de categoría; el admin sí', async () => {
  const s = await iniciar();
  try {
    const ids = escenario(s.db, s.dir);
    const admin = await s.sesion('admin');
    const secre = await s.sesion('secre');

    // Cobro sin datos de pago: el admin ve el enlace a Configuración; la secretaria no.
    let a = (await admin.req('GET', `/cobros/${ids.cobroId}`)).text;
    let b = (await secre.req('GET', `/cobros/${ids.cobroId}`)).text;
    assert.ok(a.includes('Falta configurar los datos de pago.'), 'admin ve que faltan los datos de pago');
    assert.ok(a.includes('href="/configuracion"'));
    assert.ok(!b.includes('Falta configurar los datos de pago'), 'secretaria no ve el aviso de configuración');
    assert.ok(!b.includes('href="/configuracion"'), 'secretaria no ve el enlace a Configuración');
    assert.ok(b.includes('name="archivo"'), 'secretaria sí sube comprobantes (pagos.revisar)');

    // Solicitud: la categoría solo se puede corregir con estudiantes.categoria (admin).
    a = (await admin.req('GET', `/solicitudes/${ids.sid}`)).text;
    b = (await secre.req('GET', `/solicitudes/${ids.sid}`)).text;
    assert.ok(a.includes('name="categoria_codigo"'), 'admin ve el selector de categoría');
    assert.ok(!b.includes('name="categoria_codigo"'), 'secretaria no ve el selector de categoría');
    assert.ok(a.includes('Aprobar y registrar estudiante') && b.includes('Aprobar y registrar estudiante'), 'ambos aprueban la inscripción');

    // Alta de estudiante: mismo criterio.
    a = (await admin.req('GET', '/estudiantes/nuevo')).text;
    b = (await secre.req('GET', '/estudiantes/nuevo')).text;
    assert.ok(a.includes('name="categoria_codigo"'), 'admin ve la categoría en el alta');
    assert.ok(!b.includes('name="categoria_codigo"'), 'secretaria no ve la categoría en el alta');

    // Comprobante: aprobar y rechazar los ven ambos mientras esté pendiente.
    for (const cliente of [admin, secre]) {
      const h = (await cliente.req('GET', `/comprobantes/${ids.cm}`)).text;
      assert.ok(h.includes('Aprobar y marcar como pagado'));
      assert.ok(h.includes(`action="/comprobantes/${ids.cm}/rechazar"`));
    }
  } finally {
    s.cerrar();
  }
});

test('permisos: la secretaria no corrige la categoría aunque la envíe; el docente no actúa aunque tenga token', async () => {
  const s = await iniciar();
  try {
    const ids = escenario(s.db, s.dir);
    const secre = await s.sesion('secre');
    const tokenSecre = secre.csrf((await secre.req('GET', `/solicitudes/${ids.sid}`)).text);

    // La secretaria aprueba enviando una categoría distinta a la de la edad: el servidor la ignora.
    let r = await secre.req('POST', `/solicitudes/${ids.sid}/aprobar`, { form: { _csrf: tokenSecre, categoria_codigo: 'ODI 3' } });
    assert.equal(r.status, 302);
    const estudiante = s.db.prepare('SELECT categoria_codigo FROM estudiantes WHERE id = ?')
      .get(s.db.prepare('SELECT estudiante_id FROM solicitudes_registro WHERE id = ?').get(ids.sid).estudiante_id);
    assert.equal(estudiante.categoria_codigo, 'ODI 2', 'la categoría sigue la edad (9 años = ODI 2)');

    // El docente no puede actuar sobre cobros, comprobantes, solicitudes ni configuración.
    const docente = await s.sesion('docente');
    const tokenDoc = docente.csrf((await docente.req('GET', '/estudiantes')).text);
    const casos = [
      ['/cobros/generar', { _csrf: tokenDoc, periodo: '2026-07' }],
      [`/cobros/${ids.cobroId}/efectivo`, { _csrf: tokenDoc }],
      [`/comprobantes/${ids.cm}/aprobar`, { _csrf: tokenDoc, monto: '250', nro_operacion: 'OP-DOC', fecha_pago: '2026-05-09' }],
      [`/comprobantes/${ids.cm}/rechazar`, { _csrf: tokenDoc, motivo: 'No debería' }],
      ['/enlaces', { _csrf: tokenDoc, etiqueta: 'Del docente', dias: '30' }],
      ['/configuracion/recalcular', { _csrf: tokenDoc }],
    ];
    for (const [p, form] of casos) {
      assert.equal((await docente.req('POST', p, { form })).status, 403, `docente recibe 403 en ${p}`);
    }
    assert.equal(s.db.prepare('SELECT estado FROM cobros WHERE id = ?').get(ids.cobroId).estado, 'pendiente');
    assert.equal(s.db.prepare('SELECT estado FROM comprobantes WHERE id = ?').get(ids.cm).estado, 'pendiente');
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM enlaces_registro').get().n, 1);

    // La secretaria no guarda la configuración aunque tenga token válido.
    const tokenSecre2 = secre.csrf((await secre.req('GET', `/cobros/${ids.cobroId}`)).text);
    r = await secre.req('POST', '/configuracion/general', { form: { _csrf: tokenSecre2, referencia_edad: 'registro', dia_vencimiento: '5', modo_pago: 'qr', datos_pago: '' } });
    assert.equal(r.status, 403);
    assert.equal(getConfig(s.db, 'modo_pago'), 'comprobantes');
  } finally {
    s.cerrar();
  }
});

// ---------- Campo trampa del formulario público y edades ----------

test('formulario público: el campo trampa .hp va oculto; un bot que lo llena no crea nada; edades 4 a 16 entran y 3 y 17 se rechazan', async () => {
  const s = await iniciar();
  try {
    const { db } = s;
    const eid = registro.crearEnlace(db, { etiqueta: 'Enlace Ficticio Público', dias: 30 }, ADMIN);
    const token = db.prepare('SELECT token FROM enlaces_registro WHERE id = ?').get(eid).token;
    const anonimo = client(s.base);

    const html = (await anonimo.req('GET', `/registro/${token}`)).text;
    assert.match(html, /<div class="hp"[^>]*>[\s\S]*?<input name="website"[^>]*>[\s\S]*?<\/div>/, 'el campo trampa está dentro de .hp');
    const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
    assert.match(css, /\.hp\s*\{[^}]*position:\s*absolute/, 'la hoja de estilos saca .hp de la vista');

    // Sin token CSRF el envío se rechaza y no crea solicitud.
    let r = await anonimo.req('POST', `/registro/${token}`, { form: solicitudPublica({ nombres: 'Sin Token Ficticio' }) });
    assert.equal(r.status, 403);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM solicitudes_registro').get().n, 0);

    // Un bot que llena el campo trampa recibe la página de gracias y no se guarda nada.
    const token2 = anonimo.csrf(html);
    r = await anonimo.req('POST', `/registro/${token}`, { form: { ...solicitudPublica({ nombres: 'Bot Ficticio' }), _csrf: token2, website: 'http://spam.test' } });
    assert.equal(r.status, 302);
    assert.equal(r.location, '/registro/gracias');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM solicitudes_registro').get().n, 0, 'el envío con trampa no crea solicitud');

    // Los límites de edad del formulario público (cuatro envíos contados por el límite de IP).
    const porEdad = async (edad, nombre) => anonimo.req('POST', `/registro/${token}`, {
      form: { ...solicitudPublica({ nombres: nombre, fecha_nacimiento: birthForAge(edad) }), _csrf: token2, website: '' },
    });
    r = await porEdad(4, 'Limite Ficticio Cuatro');
    assert.equal(r.status, 302, '4 años se acepta');
    r = await porEdad(16, 'Limite Ficticio Dieciseis');
    assert.equal(r.status, 302, '16 años se acepta');
    r = await porEdad(3, 'Limite Ficticio Tres');
    sinFallos(r, 422, 'edad 3');
    assert.ok(campo(r.text, 'fecha_nacimiento').includes('La edad calculada (3 años) está fuera del rango de 4 a 16 años.'));
    r = await porEdad(17, 'Limite Ficticio Diecisiete');
    sinFallos(r, 422, 'edad 17');
    assert.ok(campo(r.text, 'fecha_nacimiento').includes('La edad calculada (17 años) está fuera del rango de 4 a 16 años.'));

    const solicitudes = db.prepare('SELECT nombres, categoria_codigo, estado FROM solicitudes_registro ORDER BY id').all();
    assert.deepEqual(solicitudes.map((x) => [x.nombres, x.categoria_codigo, x.estado]), [
      ['Limite Ficticio Cuatro', 'ODI 1', 'pendiente'],
      ['Limite Ficticio Dieciseis', 'ODI 3', 'pendiente'],
    ]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM estudiantes').get().n, 0, 'ninguna solicitud crea estudiante');
  } finally {
    s.cerrar();
  }
});

// ---------- Texto para WhatsApp ----------

test('el texto para WhatsApp no incluye el nombre del estudiante ni del tutor', async () => {
  const s = await iniciar();
  try {
    const { db } = s;
    setConfig(db, 'datos_pago', 'Banco Ficticio · cuenta 000-111 · titular Lucky Academia de Inglés');
    const estudiante = alumno(db, 'Estudiante Ficticio Sin Nombre En Texto', {}, 'Tutora Ficticia Sin Nombre En Texto');
    billing.generarCobros(db, PERIODO, ADMIN);
    const cobro = cobroDe(db, estudiante);
    const c = await s.sesion('admin');
    const html = (await c.req('GET', `/cobros/${cobro.id}`)).text;
    const texto = html.match(/<textarea id="texto-pago"[^>]*>([\s\S]*?)<\/textarea>/);
    assert.ok(texto, 'hay un texto para copiar');
    assert.ok(texto[1].includes(`Referencia: ${cobro.referencia}`));
    assert.ok(texto[1].includes(`Monto: Bs ${cobro.monto}`));
    assert.ok(texto[1].includes('Banco Ficticio'), 'incluye los datos para pagar');
    assert.ok(!texto[1].includes('Estudiante Ficticio'), 'no incluye el nombre del estudiante');
    assert.ok(!texto[1].includes('Sin Nombre En Texto'), 'no incluye el nombre del estudiante en ninguna parte');
    assert.ok(!texto[1].includes('Tutora Ficticia'), 'no incluye el nombre del tutor');
  } finally {
    s.cerrar();
  }
});

// ---------- Pestañas de estado: enlaces válidos y filtros reales ----------

test('pestañas de cobros: enlaces válidos sin undefined, filtran de verdad y las cifras suman bien', async () => {
  const s = await iniciar();
  try {
    const { db } = s;
    const pagado = alumno(db, 'Alumno Ficticio Pagado');
    alumno(db, 'Alumno Ficticio Pendiente');
    alumno(db, 'Alumno Ficticio Descuento', { descuento_pct: 15 });
    billing.generarCobros(db, PERIODO, ADMIN);
    payments.registrarPagoManual(db, cobroDe(db, pagado).id, ADMIN);
    const c = await s.sesion('admin');

    const base = (await c.req('GET', `/cobros?periodo=${PERIODO}`));
    sinFallos(base, 200, 'cobros');
    const tabs = pestanas(base.text, 'Estado');
    assert.deepEqual(tabs.map((t) => t.texto), ['Todos', 'Pendientes', 'Pagados', 'Anulados']);
    assert.ok(tabs[0].activa, '«Todos» está activa sin filtro');

    for (const t of tabs) {
      assert.ok(!t.href.includes('undefined'), `la pestaña ${t.texto} no lleva undefined`);
      const url = new URL(t.href, 'http://local.test');
      assert.equal(url.pathname, '/cobros');
      assert.equal(url.searchParams.get('periodo'), PERIODO, `la pestaña ${t.texto} conserva el periodo`);
      sinFallos(await c.req('GET', url.pathname + url.search), 200, `pestaña ${t.texto}`);
    }

    const filtrar = async (texto) => {
      const t = pestanas(base.text, 'Estado').find((x) => x.texto === texto);
      return (await c.req('GET', t.href)).text;
    };
    const pagados = await filtrar('Pagados');
    assert.ok(pagados.includes('Alumno Ficticio Pagado'));
    assert.ok(!pagados.includes('Alumno Ficticio Pendiente'), 'Pagados no muestra los pendientes');
    const pendientes = await filtrar('Pendientes');
    assert.ok(pendientes.includes('Alumno Ficticio Pendiente'));
    assert.ok(!pendientes.includes('Alumno Ficticio Pagado'), 'Pendientes no muestra los pagados');
    const anulados = await filtrar('Anulados');
    assert.ok(!anulados.includes('Alumno Ficticio Pagado') && !anulados.includes('Alumno Ficticio Pendiente'));

    // Cifras: cobrado 250 (pagado); por cobrar 250 + 213 (descuento de 15 % redondeado a Bs enteros); total 713.
    assert.match(base.text, /Cobrado<\/span><strong>Bs 250<\/strong>/);
    assert.match(base.text, /Por cobrar<\/span><strong>Bs 463<\/strong>/);
    assert.match(base.text, /Total del mes<\/span><strong>Bs 713<\/strong>/);
    assert.ok(pendientes.includes('Bs 213'), 'el descuento de 15 % muestra Bs 213 entero');
  } finally {
    s.cerrar();
  }
});

test('pestañas de solicitudes: enlaces válidos y cada pestaña muestra solo su estado', async () => {
  const s = await iniciar();
  try {
    const { db } = s;
    const eid = registro.crearEnlace(db, { etiqueta: 'Enlace Ficticio Pestañas', dias: 30 }, ADMIN);
    const token = db.prepare('SELECT token FROM enlaces_registro WHERE id = ?').get(eid).token;
    registro.enviarSolicitud(db, token, solicitudPublica({ nombres: 'Solicitante Ficticio Pendiente' }));
    const rechazada = registro.enviarSolicitud(db, token, solicitudPublica({ nombres: 'Solicitante Ficticio Rechazado' }));
    registro.rechazarSolicitud(db, rechazada, 'Motivo ficticio', ADMIN);
    const c = await s.sesion('admin');

    const base = await c.req('GET', '/solicitudes');
    sinFallos(base, 200, 'solicitudes');
    const tabs = pestanas(base.text, 'Estado');
    assert.deepEqual(tabs.map((t) => t.texto), ['pendiente', 'aprobada', 'rechazada']);
    assert.ok(tabs[0].activa, 'por defecto está activa «pendiente»');
    for (const t of tabs) {
      assert.ok(!t.href.includes('undefined'));
      const url = new URL(t.href, 'http://local.test');
      sinFallos(await c.req('GET', url.pathname + url.search), 200, `pestaña ${t.texto}`);
    }

    const pendientes = base.text;
    assert.ok(pendientes.includes('Solicitante Ficticio Pendiente'));
    assert.ok(!pendientes.includes('Solicitante Ficticio Rechazado'));
    const r = await c.req('GET', '/solicitudes?estado=rechazada');
    assert.ok(pestanas(r.text, 'Estado').find((t) => t.texto === 'rechazada').activa);
    assert.ok(r.text.includes('Solicitante Ficticio Rechazado'));
    assert.ok(!r.text.includes('Solicitante Ficticio Pendiente'));
    const aprobadas = await c.req('GET', '/solicitudes?estado=aprobada');
    assert.ok(aprobadas.text.includes('No hay solicitudes aprobadas.'), 'la pestaña vacía lo dice');
  } finally {
    s.cerrar();
  }
});

// ---------- Estados relevantes de cada vista ----------

test('cobros y cobro: vacío, pendiente y pagado se renderizan sin error', async () => {
  const s = await iniciar();
  try {
    const c = await s.sesion('admin');
    sinFallos(await c.req('GET', '/cobros?periodo=2026-06'), 200, 'cobros vacíos');
    assert.match((await c.req('GET', '/cobros?periodo=2026-06')).text, /No hay cobros para este periodo\./);

    const { db } = s;
    const pagado = alumno(db, 'Alumno Ficticio Estado Pagado');
    const pendiente = alumno(db, 'Alumno Ficticio Estado Pendiente');
    billing.generarCobros(db, PERIODO, ADMIN);
    payments.registrarPagoManual(db, cobroDe(db, pagado).id, ADMIN);

    const p = await c.req('GET', `/cobros/${cobroDe(db, pagado).id}`);
    sinFallos(p, 200, 'cobro pagado');
    assert.ok(p.text.includes('<dt>Pagado el</dt>') && p.text.includes('<dt>Método</dt>'));
    assert.ok(!p.text.includes('Registrar pago en efectivo'), 'un cobro pagado no ofrece pagar otra vez');
    assert.ok(!p.text.includes('Datos para pagar'));

    const q = await c.req('GET', `/cobros/${cobroDe(db, pendiente).id}`);
    sinFallos(q, 200, 'cobro pendiente');
    assert.ok(q.text.includes('Registrar pago en efectivo'));
    assert.ok(q.text.includes('Datos para pagar'));
  } finally {
    s.cerrar();
  }
});

test('comprobantes: vacío, pendiente, aprobado y rechazado se renderizan sin error', async () => {
  const s = await iniciar();
  try {
    const { db, dir } = s;
    const c = await s.sesion('secre');
    sinFallos(await c.req('GET', '/comprobantes'), 200, 'comprobantes vacíos');
    assert.match((await c.req('GET', '/comprobantes')).text, /No hay comprobantes pendientes de revisión\./);

    const a = alumno(db, 'Alumno Ficticio Comprobante Aprobado');
    const r1 = alumno(db, 'Alumno Ficticio Comprobante Rechazado');
    const p = alumno(db, 'Alumno Ficticio Comprobante Pendiente');
    billing.generarCobros(db, PERIODO, ADMIN);
    const cobroA = cobroDe(db, a);
    const cobroR = cobroDe(db, r1);
    const cobroP = cobroDe(db, p);
    const cmA = comprobantes.subirComprobante(db, { cobroId: cobroA.id, archivo: { buffer: JPG, originalname: 'a.jpg' }, user: SECRE, dir }).id;
    const cmR = comprobantes.subirComprobante(db, { cobroId: cobroR.id, archivo: { buffer: JPG, originalname: 'r.jpg' }, user: SECRE, dir }).id;
    const cmP = comprobantes.subirComprobante(db, { cobroId: cobroP.id, archivo: { buffer: JPG, originalname: 'p.jpg' }, user: SECRE, dir }).id;
    comprobantes.aprobarComprobante(db, cmA, { monto: cobroA.monto, nro_operacion: 'OP-FICT-0001', fecha_pago: '2026-05-09' }, SECRE);
    comprobantes.rechazarComprobante(db, cmR, 'Monto que no coincide ficticio', SECRE);

    const lista = await c.req('GET', '/comprobantes');
    sinFallos(lista, 200, 'comprobantes con pendiente');
    assert.ok(lista.text.includes(`href="/comprobantes/${cmP}"`));
    assert.ok(!lista.text.includes(`href="/comprobantes/${cmA}"`), 'el aprobado no aparece como pendiente');

    const pendiente = await c.req('GET', `/comprobantes/${cmP}`);
    sinFallos(pendiente, 200, 'comprobante pendiente');
    assert.ok(pendiente.text.includes('Aprobar y marcar como pagado'));
    assert.ok(pendiente.text.includes('name="motivo"'));

    const aprobado = await c.req('GET', `/comprobantes/${cmA}`);
    sinFallos(aprobado, 200, 'comprobante aprobado');
    assert.ok(aprobado.text.includes('Número de operación'));
    assert.ok(!aprobado.text.includes('Aprobar y marcar como pagado'), 'aprobado no ofrece aprobar de nuevo');
    assert.ok(!aprobado.text.includes('name="motivo"'));

    const rechazado = await c.req('GET', `/comprobantes/${cmR}`);
    sinFallos(rechazado, 200, 'comprobante rechazado');
    assert.ok(rechazado.text.includes('Monto que no coincide ficticio'));
    assert.ok(!rechazado.text.includes('name="motivo"'), 'rechazado no ofrece rechazar de nuevo');
  } finally {
    s.cerrar();
  }
});

test('enlaces: vigente, vencido y desactivado se muestran y el público responde según su estado', async () => {
  const s = await iniciar();
  try {
    const { db } = s;
    const vigente = registro.crearEnlace(db, { etiqueta: 'Enlace Ficticio Vigente', dias: 30 }, ADMIN);
    const vencido = registro.crearEnlace(db, { etiqueta: 'Enlace Ficticio Vencido', dias: 30 }, ADMIN);
    const desactivado = registro.crearEnlace(db, { etiqueta: 'Enlace Ficticio Desactivado', dias: 30 }, ADMIN);
    db.prepare("UPDATE enlaces_registro SET expira_at = '2020-01-01 00:00:00' WHERE id = ?").run(vencido);
    registro.desactivarEnlace(db, desactivado, ADMIN);
    const tokenVencido = db.prepare('SELECT token FROM enlaces_registro WHERE id = ?').get(vencido).token;
    const tokenDesactivado = db.prepare('SELECT token FROM enlaces_registro WHERE id = ?').get(desactivado).token;
    const tokenVigente = db.prepare('SELECT token FROM enlaces_registro WHERE id = ?').get(vigente).token;
    const c = await s.sesion('admin');

    const lista = await c.req('GET', '/enlaces');
    sinFallos(lista, 200, 'enlaces');
    for (const etiqueta of ['>Activo</span>', '>Vencido</span>', '>Desactivado</span>']) {
      assert.ok(lista.text.includes(etiqueta), `el listado muestra ${etiqueta}`);
    }

    const qr = await c.req('GET', `/enlaces/${vencido}/qr`);
    sinFallos(qr, 200, 'QR de enlace vencido');
    assert.ok(qr.text.includes('Vence el 01/01/2020'));

    const publico = client(s.base);
    const pVencido = await publico.req('GET', `/registro/${tokenVencido}`);
    sinFallos(pVencido, 410, 'registro con enlace vencido');
    assert.ok(pVencido.text.includes('Enlace no disponible'));
    assert.equal((await publico.req('GET', `/registro/${tokenDesactivado}`)).status, 410, 'registro con enlace desactivado');
    const pVigente = await publico.req('GET', `/registro/${tokenVigente}`);
    sinFallos(pVigente, 200, 'registro con enlace vigente');
    assert.ok(pVigente.text.includes('<h1>Inscripción</h1>'));
    sinFallos(await publico.req('GET', '/registro/gracias'), 200, 'página de gracias');
  } finally {
    s.cerrar();
  }
});

test('solicitudes: pendiente, aprobada y rechazada muestran lo que corresponde; revisión de pagos con y sin avisos', async () => {
  const s = await iniciar();
  try {
    const { db } = s;
    const eid = registro.crearEnlace(db, { etiqueta: 'Enlace Ficticio Estados', dias: 30 }, ADMIN);
    const token = db.prepare('SELECT token FROM enlaces_registro WHERE id = ?').get(eid).token;
    const pendiente = registro.enviarSolicitud(db, token, solicitudPublica({ nombres: 'Solicitante Ficticio Abierto' }));
    const aprobada = registro.enviarSolicitud(db, token, solicitudPublica({ nombres: 'Solicitante Ficticio Aprobado' }));
    const rechazada = registro.enviarSolicitud(db, token, solicitudPublica({ nombres: 'Solicitante Ficticio Descartado' }));
    registro.aprobarSolicitud(db, aprobada, ADMIN, { categoria_codigo: '', canOverride: false });
    registro.rechazarSolicitud(db, rechazada, 'Motivo ficticio del rechazo', ADMIN);
    const c = await s.sesion('admin');

    let r = await c.req('GET', `/solicitudes/${pendiente}`);
    sinFallos(r, 200, 'solicitud pendiente');
    assert.ok(r.text.includes('Aprobar y registrar estudiante'));

    r = await c.req('GET', `/solicitudes/${aprobada}`);
    sinFallos(r, 200, 'solicitud aprobada');
    assert.ok(r.text.includes('Ver estudiante'));
    assert.ok(!r.text.includes('Aprobar y registrar estudiante'));

    r = await c.req('GET', `/solicitudes/${rechazada}`);
    sinFallos(r, 200, 'solicitud rechazada');
    assert.ok(r.text.includes('Motivo: Motivo ficticio del rechazo'));
    assert.ok(!r.text.includes('name="categoria_codigo"'));

    // Revisión de pagos: vacío y con un aviso que no se aplicó.
    sinFallos(await c.req('GET', '/pagos/revision'), 200, 'revisión vacía');
    assert.match((await c.req('GET', '/pagos/revision')).text, /No hay avisos pendientes de revisión\./);
    payments.procesarNotificacionBanco(db, { evento_id: 'EVT-FICT-0001', referencia: 'LKY-FICTICIA-0001', monto: 250 });
    r = await c.req('GET', '/pagos/revision');
    sinFallos(r, 200, 'revisión con aviso');
    assert.ok(r.text.includes('referencia_desconocida'));
    assert.ok(r.text.includes('LKY-FICTICIA-0001'));
    assert.ok(r.text.includes('Bs 250'));
  } finally {
    s.cerrar();
  }
});

test('tutores, configuración, reportes, auditoría, login y páginas de error se renderizan sin error', async () => {
  const s = await iniciar();
  try {
    const ids = escenario(s.db, s.dir);
    const c = await s.sesion('admin');

    let r = await c.req('GET', '/tutores');
    sinFallos(r, 200, 'tutores');
    assert.ok(r.text.includes('Tutora Ficticia Fase Dos'));
    r = await c.req('GET', '/tutores?q=zzz-sin-resultado');
    sinFallos(r, 200, 'tutores sin resultados');
    assert.match(r.text, /No hay tutores registrados\./);

    r = await c.req('GET', `/tutores/${ids.tutorId}/editar`);
    sinFallos(r, 200, 'editar tutor');
    assert.ok(r.text.includes('value="Tutora Ficticia Fase Dos"'));
    r = await c.req('POST', `/tutores/${ids.tutorId}`, { form: { _csrf: c.csrf(r.text), nombre: 'Tutora Ficticia Fase Dos', celular: '' } });
    sinFallos(r, 422, 'tutor sin celular');
    assert.ok(r.text.includes('con-error'));
    sinFallos(await c.req('GET', '/tutores/nuevo'), 200, 'nuevo tutor');

    r = await c.req('GET', '/configuracion');
    sinFallos(r, 200, 'configuración');
    assert.ok(r.text.includes('Categorías ODI') && r.text.includes('Recalcular categorías'));

    r = await c.req('GET', `/reportes?periodo=${PERIODO}`);
    sinFallos(r, 200, 'reportes');
    assert.ok(r.text.includes(`Reportes de ${PERIODO}`));
    assert.ok(r.text.includes('Morosos (vencidos)'));

    r = await c.req('GET', '/auditoria');
    sinFallos(r, 200, 'auditoría');
    assert.ok(r.text.includes('<h1>Auditoría</h1>'));

    // Login con clave incorrecta: 401 y el aviso junto al formulario.
    const anonimo = client(s.base);
    const token = anonimo.csrf((await anonimo.req('GET', '/login')).text);
    r = await anonimo.req('POST', '/login', { form: { username: 'admin', password: 'clave-equivocada-ficticia', _csrf: token } });
    sinFallos(r, 401, 'login fallido');
    assert.ok(r.text.includes('Usuario o contraseña incorrectos.'));
    assert.ok(r.text.includes('class="flash error"'));

    // Errores: 403 para el docente y 404 para una ruta que no existe.
    const docente = await s.sesion('docente');
    r = await docente.req('GET', '/configuracion');
    sinFallos(r, 403, 'error 403');
    assert.ok(r.text.includes('Error 403'));
    r = await c.req('GET', '/ruta-que-no-existe-ficticia');
    sinFallos(r, 404, 'error 404');
    assert.ok(r.text.includes('No encontramos esta página'));
  } finally {
    s.cerrar();
  }
});

// Campo `name` dentro de su <label> (incluye su error si lo tiene).
function campo(html, name) {
  const i = html.indexOf(`name="${name}"`);
  assert.ok(i >= 0, `hay un campo ${name}`);
  return html.slice(html.lastIndexOf('<label', i), html.indexOf('</label>', i) + '</label>'.length);
}
