'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/auth');
const registro = require('../src/services/registro');
const billing = require('../src/services/billing');
const { ValidationError, AppError } = require('../src/errors');

const ADMIN = { id: 1, username: 'admin', rol: 'admin' };

function birthForAge(age) {
  const t = new Date();
  return `${t.getFullYear() - age}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

function newDb() {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO usuarios (username, nombre, password_hash, rol, created_at) VALUES ('admin','Admin','x','admin','2026-01-01')").run();
  return db;
}

function formulario(overrides = {}) {
  return {
    nombres: 'Sofía Mamani', fecha_nacimiento: birthForAge(9), contacto_emergencia_nombre: 'Abuela',
    contacto_emergencia_celular: '70000000', consentimiento: 'on',
    t_nombre: 'Rosa Mamani', t_celular: '71234567', t_parentesco: 'madre',
    ...overrides,
  };
}

function enlaceActivo(db) {
  const id = registro.crearEnlace(db, { etiqueta: 'Enero 2027', dias: 30 }, ADMIN);
  return db.prepare('SELECT * FROM enlaces_registro WHERE id = ?').get(id);
}

// ---------- Servicio ----------

test('el formulario público crea solo una solicitud pendiente: no estudiante ni cobros', () => {
  const db = newDb();
  const enlace = enlaceActivo(db);
  const id = registro.enviarSolicitud(db, enlace.token, formulario());
  const s = registro.getSolicitud(db, id);
  assert.equal(s.estado, 'pendiente');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM estudiantes').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cobros').get().n, 0);
});

test('el público no puede elegir la categoría: la asigna la edad', () => {
  const db = newDb();
  const enlace = enlaceActivo(db);
  const id = registro.enviarSolicitud(db, enlace.token, formulario({ categoria_codigo: 'ODI 3' }));
  assert.equal(registro.getSolicitud(db, id).categoria_codigo, 'ODI 2');
});

test('valida edad y datos del tutor antes de guardar', () => {
  const db = newDb();
  const enlace = enlaceActivo(db);
  assert.throws(
    () => registro.enviarSolicitud(db, enlace.token, formulario({ fecha_nacimiento: birthForAge(20) })),
    (err) => err instanceof ValidationError && err.errors.fecha_nacimiento !== undefined
  );
  assert.throws(
    () => registro.enviarSolicitud(db, enlace.token, formulario({ t_celular: 'no-es-celular' })),
    (err) => err.errors.t_celular !== undefined
  );
  assert.throws(
    () => registro.enviarSolicitud(db, enlace.token, formulario({ consentimiento: undefined })),
    (err) => err.errors.consentimiento !== undefined
  );
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM solicitudes_registro').get().n, 0);
});

test('un enlace desactivado o vencido ya no acepta solicitudes', () => {
  const db = newDb();
  const enlace = enlaceActivo(db);
  registro.desactivarEnlace(db, enlace.id, ADMIN);
  assert.throws(() => registro.enviarSolicitud(db, enlace.token, formulario()), (err) => err instanceof AppError && err.status === 410);

  const otro = enlaceActivo(db);
  db.prepare("UPDATE enlaces_registro SET expira_at = '2000-01-01 00:00:00' WHERE id = ?").run(otro.id);
  assert.equal(registro.enlaceVigente(db, otro.token), null);
});

test('aprobar crea el estudiante y su tutor; después sí se pueden generar cobros', () => {
  const db = newDb();
  const enlace = enlaceActivo(db);
  const solicitudId = registro.enviarSolicitud(db, enlace.token, formulario());
  const estudianteId = registro.aprobarSolicitud(db, solicitudId, ADMIN, { canOverride: false });

  const s = registro.getSolicitud(db, solicitudId);
  assert.equal(s.estado, 'aprobada');
  assert.equal(s.estudiante_id, estudianteId);
  const est = db.prepare('SELECT * FROM estudiantes WHERE id = ?').get(estudianteId);
  assert.equal(est.categoria_codigo, 'ODI 2');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM estudiante_tutor WHERE estudiante_id = ?').get(estudianteId).n, 1);

  assert.deepEqual(billing.generarCobros(db, '2027-02', ADMIN), { creados: 1, omitidos: 0 });
});

test('una solicitud no se puede aprobar dos veces ni aprobar si ya fue rechazada', () => {
  const db = newDb();
  const enlace = enlaceActivo(db);
  const a = registro.enviarSolicitud(db, enlace.token, formulario());
  registro.aprobarSolicitud(db, a, ADMIN, {});
  assert.throws(() => registro.aprobarSolicitud(db, a, ADMIN, {}), (err) => err.status === 409);

  const b = registro.enviarSolicitud(db, enlace.token, formulario({ nombres: 'Otro Niño' }));
  registro.rechazarSolicitud(db, b, 'Datos incompletos', ADMIN);
  assert.equal(registro.getSolicitud(db, b).estado, 'rechazada');
  assert.throws(() => registro.aprobarSolicitud(db, b, ADMIN, {}), (err) => err.status === 409);
});

test('rechazar exige un motivo y no crea estudiante', () => {
  const db = newDb();
  const enlace = enlaceActivo(db);
  const id = registro.enviarSolicitud(db, enlace.token, formulario());
  assert.throws(() => registro.rechazarSolicitud(db, id, '  ', ADMIN), (err) => err.errors.motivo !== undefined);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM estudiantes').get().n, 0);
});

// ---------- HTTP ----------

function cliente(base) {
  let cookie = '';
  const req = async (method, path, { form } = {}) => {
    const headers = { cookie };
    let body;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(form).toString();
    }
    const res = await fetch(base + path, { method, headers, body, redirect: 'manual' });
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (sc.length) cookie = sc[0].split(';')[0];
    return { status: res.status, location: res.headers.get('location'), text: await res.text() };
  };
  const csrf = (html) => (html.match(/name="_csrf" value="([^"]+)"/) || [])[1];
  return { req, csrf };
}

const CONFIG = {
  sessionSecret: 's', secureCookies: false, webhookSecret: 'w', qrProvider: 'mock',
  bisa: { apiUrl: '', apiKey: '' }, loginMaxAttempts: 5, loginLockMinutes: 15, publicUrl: 'https://app.test.bo',
};

test('flujo por HTTP: QR, formulario público, honeypot, aprobación y límite de intentos', async () => {
  const db = newDb();
  db.prepare('UPDATE usuarios SET password_hash = ? WHERE id = 1').run(hashPassword('clave-de-prueba-1'));
  const server = createApp({ db, config: CONFIG }).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const c = cliente(base);
    let r = await c.req('GET', '/login');
    let token = c.csrf(r.text);
    r = await c.req('POST', '/login', { form: { username: 'admin', password: 'clave-de-prueba-1', _csrf: token } });
    assert.equal(r.status, 302);

    // El personal crea un enlace y ve su QR.
    r = await c.req('GET', '/enlaces');
    token = c.csrf(r.text);
    r = await c.req('POST', '/enlaces', { form: { _csrf: token, etiqueta: 'Inscripciones', dias: '30' } });
    assert.equal(r.status, 302);
    const enlace = db.prepare('SELECT * FROM enlaces_registro ORDER BY id DESC LIMIT 1').get();
    r = await c.req('GET', `/enlaces/${enlace.id}/qr`);
    assert.match(r.text, /<svg/);
    assert.match(r.text, /app\.test\.bo\/registro\//);

    // Sin sesión, el formulario público funciona.
    const pub = cliente(base);
    r = await pub.req('GET', `/registro/${enlace.token}`);
    assert.equal(r.status, 200);
    assert.match(r.text, /Enviar solicitud/);
    const tokenPub = pub.csrf(r.text);

    // El campo trampa: no guarda nada y responde como éxito.
    r = await pub.req('POST', `/registro/${enlace.token}`, { form: { _csrf: tokenPub, website: 'spam', ...formulario() } });
    assert.equal(r.location, '/registro/gracias');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM solicitudes_registro').get().n, 0);

    // Envío real.
    r = await pub.req('POST', `/registro/${enlace.token}`, { form: { _csrf: tokenPub, ...formulario() } });
    assert.equal(r.location, '/registro/gracias');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM solicitudes_registro').get().n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM estudiantes').get().n, 0);

    // El personal lo ve en pendientes y lo aprueba.
    r = await c.req('GET', '/solicitudes');
    assert.match(r.text, /Sofía Mamani/);
    r = await c.req('GET', '/solicitudes/1');
    token = c.csrf(r.text);
    r = await c.req('POST', '/solicitudes/1/aprobar', { form: { _csrf: token } });
    assert.equal(r.location, '/estudiantes/1');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM estudiantes').get().n, 1);

    // Límite por IP: 4 envíos inválidos más (5 en total) y el sexto se bloquea.
    for (let i = 0; i < 4; i += 1) {
      r = await pub.req('POST', `/registro/${enlace.token}`, { form: { _csrf: tokenPub, nombres: 'x' } });
      assert.equal(r.status, 422);
    }
    r = await pub.req('POST', `/registro/${enlace.token}`, { form: { _csrf: tokenPub, nombres: 'x' } });
    assert.equal(r.status, 429);

    // Un enlace desactivado deja de mostrar el formulario.
    r = await c.req('GET', '/enlaces');
    token = c.csrf(r.text);
    await c.req('POST', `/enlaces/${enlace.id}/desactivar`, { form: { _csrf: token } });
    r = await pub.req('GET', `/registro/${enlace.token}`);
    assert.equal(r.status, 410);
    assert.match(r.text, /Enlace no disponible/);
  } finally {
    server.close();
  }
});
