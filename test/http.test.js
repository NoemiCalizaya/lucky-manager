'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/auth');
const { setConfig } = require('../src/services/settings');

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

// Cliente mínimo con cookies y token CSRF, suficiente para probar formularios reales.
function client(base) {
  let cookie = '';
  const req = async (method, path, { form, raw } = {}) => {
    const headers = { cookie };
    let body;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(form).toString();
    }
    if (raw) Object.assign(headers, raw);
    const res = await fetch(base + path, { method, headers, body, redirect: 'manual' });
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

test('flujo completo por HTTP: login, registro, cobros, QR, aviso del banco y permisos', async () => {
  const db = openDatabase(':memory:');
  // Este flujo prueba el QR y el aviso del banco, que solo existen con modo_pago = qr (el predeterminado es comprobantes).
  setConfig(db, 'modo_pago', 'qr');
  const pass = 'clave-de-prueba-1';
  db.prepare('INSERT INTO usuarios (username, nombre, password_hash, rol, created_at) VALUES (?,?,?,?,?)')
    .run('admin', 'Admin Prueba', hashPassword(pass), 'admin', '2026-01-01');
  db.prepare('INSERT INTO usuarios (username, nombre, password_hash, rol, created_at) VALUES (?,?,?,?,?)')
    .run('docente', 'Docente Prueba', hashPassword(pass), 'docente', '2026-01-01');

  const app = createApp({ db, config: CONFIG });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    // Sin sesión se redirige al login.
    const c = client(base);
    let r = await c.req('GET', '/estudiantes');
    assert.equal(r.status, 302);
    assert.equal(r.location, '/login');

    // Login con token CSRF.
    r = await c.req('GET', '/login');
    assert.equal(r.status, 200);
    let token = c.csrf(r.text);
    assert.ok(token, 'la página de login trae token CSRF');

    // Un POST sin token se rechaza.
    r = await c.req('POST', '/login', { form: { username: 'admin', password: pass } });
    assert.equal(r.status, 403);

    r = await c.req('POST', '/login', { form: { username: 'admin', password: pass, _csrf: token } });
    assert.equal(r.status, 302);
    assert.equal(r.location, '/estudiantes');

    // Formulario de nuevo estudiante.
    r = await c.req('GET', '/estudiantes/nuevo');
    assert.equal(r.status, 200);
    token = c.csrf(r.text);

    // Registro con edad fuera de rango: vuelve al formulario con el error.
    r = await c.req('POST', '/estudiantes', { form: {
      _csrf: token, nombres: 'Bebé Prueba', fecha_nacimiento: birthForAge(2),
      contacto_emergencia_nombre: 'Tío', contacto_emergencia_celular: '70000000', consentimiento: 'on',
      t_nombre: 'Madre Prueba', t_celular: '71111111', t_parentesco: 'madre', t_responsable: 'on',
    } });
    assert.equal(r.status, 422);
    assert.match(r.text, /fuera del rango de 4 a 16/);

    // Registro válido.
    token = c.csrf(r.text);
    r = await c.req('POST', '/estudiantes', { form: {
      _csrf: token, nombres: 'Ana Prueba', fecha_nacimiento: birthForAge(9), descuento_pct: '0',
      contacto_emergencia_nombre: 'Tío', contacto_emergencia_celular: '70000000', consentimiento: 'on',
      t_nombre: 'Madre Prueba', t_celular: '71111111', t_parentesco: 'madre', t_responsable: 'on',
    } });
    assert.equal(r.status, 302);
    assert.equal(r.location, '/estudiantes/1');

    r = await c.req('GET', '/estudiantes/1');
    assert.equal(r.status, 200);
    assert.match(r.text, /ODI 2/);
    assert.match(r.text, /Madre Prueba/);

    // Listado por categoría y exportación.
    r = await c.req('GET', '/estudiantes?categoria=ODI%202');
    assert.match(r.text, /Ana Prueba/);
    r = await c.req('GET', '/estudiantes?categoria=ODI%201');
    assert.doesNotMatch(r.text, /Ana Prueba/);
    r = await c.req('GET', '/estudiantes/exportar.csv');
    assert.equal(r.status, 200);
    assert.match(r.text, /Ana Prueba/);
    assert.doesNotMatch(r.text, /Tío/, 'la exportación no incluye contacto de emergencia');

    // Cobros del mes: generar, abrir detalle y pedir QR.
    r = await c.req('GET', '/cobros?periodo=2026-06');
    token = c.csrf(r.text);
    r = await c.req('POST', '/cobros/generar', { form: { _csrf: token, periodo: '2026-06' } });
    assert.equal(r.status, 302);
    const cobro = db.prepare('SELECT * FROM cobros WHERE periodo = ?').get('2026-06');
    assert.ok(cobro, 'se creó el cobro');

    r = await c.req('GET', `/cobros/${cobro.id}`);
    token = c.csrf(r.text);
    r = await c.req('POST', `/cobros/${cobro.id}/qr`, { form: { _csrf: token } });
    assert.equal(r.status, 302);
    r = await c.req('GET', `/cobros/${cobro.id}`);
    assert.match(r.text, /<svg/, 'la página muestra el QR');

    // Aviso del banco: sin secreto se rechaza; con secreto se aplica una sola vez.
    const aviso = { evento_id: 'BANCO-0001', referencia: cobro.referencia, monto: cobro.monto, pagador_nombre: 'Tía' };
    const post = (headers) => fetch(`${base}/api/pagos/notificacion`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(aviso),
    });
    assert.equal((await post({})).status, 401);
    let res = await post({ 'x-webhook-secret': 'webhook-test-secret' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).resultado, 'aplicado');
    res = await post({ 'x-webhook-secret': 'webhook-test-secret' });
    assert.equal((await res.json()).resultado, 'duplicado');

    r = await c.req('GET', `/cobros/${cobro.id}`);
    assert.match(r.text, /pagado/);

    // Reportes y configuración para el admin.
    r = await c.req('GET', '/reportes?periodo=2026-06');
    assert.equal(r.status, 200);
    r = await c.req('GET', '/configuracion');
    assert.equal(r.status, 200);
    r = await c.req('GET', '/auditoria');
    assert.equal(r.status, 200);
    assert.match(r.text, /crear/);

    // Cierre de sesión.
    r = await c.req('GET', '/estudiantes');
    token = c.csrf(r.text);
    await c.req('POST', '/logout', { form: { _csrf: token } });

    // Docente: puede consultar estudiantes, no cobros, tutores ni configuración.
    r = await c.req('GET', '/login');
    token = c.csrf(r.text);
    r = await c.req('POST', '/login', { form: { username: 'docente', password: pass, _csrf: token } });
    assert.equal(r.status, 302);
    r = await c.req('GET', '/estudiantes');
    assert.equal(r.status, 200);
    assert.match(r.text, /Ana Prueba/);
    r = await c.req('GET', '/estudiantes/1');
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.text, /Madre Prueba/, 'el docente no ve datos de tutores');
    r = await c.req('GET', '/cobros');
    assert.equal(r.status, 403);
    r = await c.req('GET', '/configuracion');
    assert.equal(r.status, 403);
    r = await c.req('GET', '/tutores');
    assert.equal(r.status, 403);
  } finally {
    server.close();
  }
});

test('bloquea la cuenta tras varios intentos fallidos', async () => {
  const db = openDatabase(':memory:');
  db.prepare('INSERT INTO usuarios (username, nombre, password_hash, rol, created_at) VALUES (?,?,?,?,?)')
    .run('secre', 'Secretaria', hashPassword('clave-correcta-1'), 'secretaria', '2026-01-01');
  const server = createApp({ db, config: CONFIG }).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const c = client(base);
    const token = c.csrf((await c.req('GET', '/login')).text);
    for (let i = 0; i < 5; i += 1) {
      await c.req('POST', '/login', { form: { username: 'secre', password: 'mal', _csrf: token } });
    }
    const r = await c.req('POST', '/login', { form: { username: 'secre', password: 'clave-correcta-1', _csrf: token } });
    assert.equal(r.status, 401);
    assert.match(r.text, /bloqueada/);
  } finally {
    server.close();
  }
});
