'use strict';

// Ayudas compartidas por las pruebas test/comprobantes-*.test.js.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../src/db');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/auth');
const students = require('../src/services/students');
const billing = require('../src/services/billing');
const comprobantes = require('../src/services/comprobantes');
const { ValidationError, AppError } = require('../src/errors');

const PASS = 'clave-de-prueba-1';
const PERIODO = '2026-05';
const ADMIN = { id: 1, username: 'admin', rol: 'admin' };
const SECRE = { id: 2, username: 'secretaria', rol: 'secretaria' };
const DOCENTE = { id: 3, username: 'docente', rol: 'docente' };
const CONFIG = {
  sessionSecret: 'test-secret',
  secureCookies: false,
  webhookSecret: 'webhook-test-secret',
  qrProvider: 'mock',
  bisa: { apiUrl: '', apiKey: '' },
  loginMaxAttempts: 5,
  loginLockMinutes: 15,
};
const MB = 1024 * 1024;

// ---------- Ayudas ----------

function birthForAge(age) {
  const t = new Date();
  return `${t.getFullYear() - age}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

// Base en memoria con admin (id 1), secretaria (id 2) y docente (id 3), todos con la misma clave de prueba.
function newDb() {
  const db = openDatabase(':memory:');
  const ins = db.prepare('INSERT INTO usuarios (username, nombre, password_hash, rol, created_at) VALUES (?,?,?,?,?)');
  const hash = hashPassword(PASS);
  ins.run('admin', 'Admin Prueba', hash, 'admin', '2026-01-01');
  ins.run('secretaria', 'Secretaria Prueba', hash, 'secretaria', '2026-01-01');
  ins.run('docente', 'Docente Prueba', hash, 'docente', '2026-01-01');
  return db;
}

// Carpeta temporal para los archivos; se borra al terminar la prueba.
async function conDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucky-comprobantes-'));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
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

// Archivos de prueba con la firma real de cada tipo.
function archivoJpg(tamano = 1024) {
  const b = Buffer.alloc(tamano, 0x11);
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(b);
  return b;
}
function archivoPng(tamano = 1024) {
  const b = Buffer.alloc(tamano, 0x22);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  return b;
}
function archivoPdf(tamano = 1024) {
  const b = Buffer.alloc(tamano, 0x20);
  Buffer.from('%PDF-1.7\n').copy(b);
  return b;
}

// Estudiante con su cobro del periodo (ODI 2, Bs 250). Usa datos inventados.
function crearCobro(db, { nombres = 'Estudiante Prueba', documento } = {}) {
  const input = {
    nombres, fecha_nacimiento: birthForAge(9), contacto_emergencia_nombre: 'Contacto Prueba',
    contacto_emergencia_celular: '70000000', consentimiento: 'on',
  };
  if (documento) input.documento = documento;
  const id = students.createStudent(db, input, { nombre: 'Tutor Prueba', celular: '71111111', parentesco: 'madre' }, ADMIN);
  billing.generarCobros(db, PERIODO, ADMIN);
  return db.prepare('SELECT * FROM cobros WHERE estudiante_id = ? AND periodo = ?').get(id, PERIODO);
}

function subir(db, cobro, dir, { buffer = archivoJpg(), nombre = 'comprobante-prueba.jpg', user = SECRE } = {}) {
  return comprobantes.subirComprobante(db, { cobroId: cobro.id, archivo: { buffer, originalname: nombre }, user, dir });
}

const estadoDe = (db, id) => db.prepare('SELECT estado FROM comprobantes WHERE id = ?').get(id).estado;
const estadoCobro = (db, id) => db.prepare('SELECT estado, metodo_pago, pagado_monto FROM cobros WHERE id = ?').get(id);
const contar = (db, sql) => db.prepare(sql).get().n;
const datosAprobar = (cobro, extra = {}) => ({ monto: cobro.monto, nro_operacion: 'OP-1001', fecha_pago: '2026-05-09', ...extra });
const esError = (status) => (err) => err instanceof AppError && err.status === status;
const esValidacion = (campo, patron) => (err) => err instanceof ValidationError && patron.test(err.errors[campo] || '');

// Cliente con cookies y token CSRF. Acepta formularios urlencoded o multipart (FormData).
function cliente(base) {
  let cookie = '';
  async function req(method, ruta, { form, multipart, texto } = {}) {
    const headers = { cookie };
    let body;
    if (texto) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = texto;
    }
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(form).toString();
    }
    if (multipart) body = multipart;
    const res = await fetch(base + ruta, { method, headers, body, redirect: 'manual' });
    const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (setCookie.length) cookie = setCookie[0].split(';')[0];
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, location: res.headers.get('location'), headers: res.headers, buf, text: buf.toString('utf8') };
  }
  async function token(ruta) {
    const r = await req('GET', ruta);
    const m = r.text.match(/name="_csrf" value="([^"]+)"/);
    assert.ok(m, `la página ${ruta} trae token CSRF`);
    return m[1];
  }
  async function entrar(usuario) {
    const t = await token('/login');
    const r = await req('POST', '/login', { form: { username: usuario, password: PASS, _csrf: t } });
    assert.equal(r.status, 302, `inicio de sesión de ${usuario}`);
  }
  return { req, token, entrar };
}

// Formulario de subida: el _csrf va PRIMERO, como exige la ruta (el archivo se lee después del token).
function subida({ csrf, buffer, nombre = 'comprobante-prueba.jpg', tipo = 'image/jpeg' } = {}) {
  const fd = new FormData();
  if (csrf !== undefined) fd.append('_csrf', csrf);
  if (buffer) fd.append('archivo', new Blob([buffer], { type: tipo }), nombre);
  return fd;
}

async function montarApp(db, dir) {
  const server = createApp({ db, config: { ...CONFIG, comprobantesDir: dir } }).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  return { server, base };
}

function cerrar(server) {
  server.close();
  server.closeAllConnections();
}

module.exports = {
  PERIODO,
  ADMIN,
  SECRE,
  DOCENTE,
  MB,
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
  esError,
  esValidacion,
  cliente,
  subida,
  montarApp,
  cerrar,
};
