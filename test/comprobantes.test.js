'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase, canonizarOperacion, tx } = require('../src/db');
const { DatabaseSync } = require('node:sqlite');
const { spawnSync } = require('node:child_process');
const { createApp } = require('../src/app');
const { hashPassword, can } = require('../src/auth');
const config = require('../src/config');
const students = require('../src/services/students');
const billing = require('../src/services/billing');
const payments = require('../src/services/payments');
const settings = require('../src/services/settings');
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

// ---------- Subida (C1 a C6) ----------

test('C1: sube un JPG de 1 MB, queda pendiente y el cobro sigue pendiente', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const buffer = archivoJpg(MB);
  const { id, repetidos } = subir(db, cobro, dir, { buffer, nombre: 'foto-prueba.jpg' });
  assert.deepEqual(repetidos, []);
  const fila = db.prepare('SELECT * FROM comprobantes WHERE id = ?').get(id);
  assert.equal(fila.estado, 'pendiente');
  assert.equal(fila.mime, 'image/jpeg');
  assert.equal(fila.tamano, buffer.length);
  assert.ok(fs.readFileSync(path.join(dir, fila.archivo)).equals(buffer), 'el archivo se guarda tal cual');
  assert.equal(estadoCobro(db, cobro.id).estado, 'pendiente');
}));

test('C1: acepta PNG y PDF válidos y guarda el tipo real detectado', () => conDir(async (dir) => {
  const db = newDb();
  const cobroPng = crearCobro(db, { nombres: 'Estudiante Uno', documento: '1001' });
  const cobroPdf = crearCobro(db, { nombres: 'Estudiante Dos', documento: '1002' });
  const png = subir(db, cobroPng, dir, { buffer: archivoPng(), nombre: 'transferencia.png' });
  const pdf = subir(db, cobroPdf, dir, { buffer: archivoPdf(), nombre: 'recibo.pdf' });
  assert.equal(db.prepare('SELECT mime FROM comprobantes WHERE id = ?').get(png.id).mime, 'image/png');
  assert.equal(db.prepare('SELECT mime FROM comprobantes WHERE id = ?').get(pdf.id).mime, 'application/pdf');
}));

test('C2: un .exe renombrado a .jpg se rechaza por tipo no permitido y no se guarda nada', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(300, 0)]);
  assert.throws(() => subir(db, cobro, dir, { buffer: exe, nombre: 'factura-prueba.jpg' }), esValidacion('archivo', /Tipo de archivo/));
  assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
  assert.deepEqual(archivosEn(dir), []);
}));

test('C2: un archivo sin firma de JPG, PNG ni PDF se rechaza aunque tenga extensión correcta', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  // PDF que no empieza por %PDF- (el texto aparece en medio).
  const pdfFalso = Buffer.from('Hola, esto no es un PDF %PDF-1.4 en medio del texto');
  assert.throws(() => subir(db, cobro, dir, { buffer: pdfFalso, nombre: 'recibo.pdf' }), esValidacion('archivo', /Tipo de archivo/));
  // PNG que solo dice PNG, sin la firma completa.
  assert.throws(() => subir(db, cobro, dir, { buffer: Buffer.from('PNG-no-es-imagen-real'), nombre: 'foto.png' }), esValidacion('archivo', /Tipo de archivo/));
  assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
  assert.deepEqual(archivosEn(dir), []);
}));

test('C3: el límite es 5 MB: 6 MB se rechaza y exactamente 5 MB se acepta', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  assert.equal(comprobantes.MAX_BYTES, 5 * MB);
  assert.throws(() => subir(db, cobro, dir, { buffer: archivoJpg(6 * MB), nombre: 'grande.jpg' }), esValidacion('archivo', /5 MB/));
  assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
  const justo = subir(db, cobro, dir, { buffer: archivoJpg(5 * MB), nombre: 'justo.jpg' });
  assert.equal(db.prepare('SELECT tamano FROM comprobantes WHERE id = ?').get(justo.id).tamano, 5 * MB);
}));

test('C3: un archivo vacío o sin archivo se rechaza en el campo archivo', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  assert.throws(() => subir(db, cobro, dir, { buffer: Buffer.alloc(0) }), esValidacion('archivo', /Seleccione un archivo/));
  assert.throws(() => comprobantes.subirComprobante(db, { cobroId: cobro.id, archivo: undefined, user: SECRE, dir }), esValidacion('archivo', /Seleccione un archivo/));
  assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
}));

test('C4: no se sube un comprobante a un cobro pagado ni anulado (409)', () => conDir(async (dir) => {
  const db = newDb();
  const pagado = crearCobro(db, { nombres: 'Estudiante Uno', documento: '2001' });
  payments.registrarPagoManual(db, pagado.id, ADMIN);
  assert.throws(() => subir(db, pagado, dir), esError(409));

  const anulado = crearCobro(db, { nombres: 'Estudiante Dos', documento: '2002' });
  db.prepare("UPDATE cobros SET estado = 'anulado' WHERE id = ?").run(anulado.id);
  assert.throws(() => subir(db, anulado, dir), esError(409));
  assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
}));

test('C5: tras un rechazo se sube otro comprobante: quedan dos y el nuevo está pendiente', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const primero = subir(db, cobro, dir, { nombre: 'primero.jpg' });
  comprobantes.rechazarComprobante(db, primero.id, 'La foto está cortada', ADMIN);
  const segundo = subir(db, cobro, dir, { buffer: archivoPng(), nombre: 'segundo.png' });
  const lista = comprobantes.listarPorCobro(db, cobro.id);
  assert.equal(lista.length, 2);
  assert.equal(estadoDe(db, primero.id), 'rechazado');
  assert.equal(estadoDe(db, segundo.id), 'pendiente');
  assert.equal(estadoCobro(db, cobro.id).estado, 'pendiente');
}));

test('C6: el mismo archivo en otro cobro se guarda igual y la revisión avisa del repetido', () => conDir(async (dir) => {
  const db = newDb();
  const cobroA = crearCobro(db, { nombres: 'Estudiante Uno', documento: '3001' });
  const cobroB = crearCobro(db, { nombres: 'Estudiante Dos', documento: '3002' });
  const buffer = archivoJpg(4096);
  const a = subir(db, cobroA, dir, { buffer, nombre: 'foto.jpg' });
  const b = subir(db, cobroB, dir, { buffer, nombre: 'foto.jpg' });
  assert.deepEqual(b.repetidos.map((r) => r.id), [a.id], 'avisa del comprobante repetido');
  const filaA = db.prepare('SELECT archivo FROM comprobantes WHERE id = ?').get(a.id);
  const filaB = db.prepare('SELECT archivo FROM comprobantes WHERE id = ?').get(b.id);
  assert.notEqual(filaA.archivo, filaB.archivo);
  assert.ok(fs.readFileSync(path.join(dir, filaB.archivo)).equals(buffer), 'el segundo archivo también se guarda');
  const revision = comprobantes.getComprobante(db, b.id);
  assert.deepEqual(revision.repetidos.map((r) => r.id), [a.id]);
}));

// ---------- Revisión (C7 a C15) ----------

test('C7: aprobar con monto igual y nº de operación nuevo deja el cobro pagado con método comprobante', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { id } = subir(db, cobro, dir);
  const res = comprobantes.aprobarComprobante(db, id, datosAprobar(cobro, { monto: String(cobro.monto) }), ADMIN);
  assert.deepEqual(res.rechazadosAutomaticos, []);
  assert.equal(estadoDe(db, id), 'aprobado');
  const c = estadoCobro(db, cobro.id);
  assert.equal(c.estado, 'pagado');
  assert.equal(c.metodo_pago, 'comprobante');
  assert.equal(c.pagado_monto, cobro.monto);
  const fila = db.prepare('SELECT monto, nro_operacion, fecha_pago, revisado_por FROM comprobantes WHERE id = ?').get(id);
  assert.equal(fila.monto, cobro.monto);
  assert.equal(fila.nro_operacion, 'OP-1001');
  assert.equal(fila.fecha_pago, '2026-05-09');
  assert.equal(fila.revisado_por, ADMIN.id);
}));

test('C8: aprobar con monto distinto da error de validación y no cambia nada', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { id } = subir(db, cobro, dir);
  assert.throws(() => comprobantes.aprobarComprobante(db, id, datosAprobar(cobro, { monto: cobro.monto + 1 }), ADMIN), esValidacion('monto', /igual al del cobro/));
  assert.throws(() => comprobantes.aprobarComprobante(db, id, datosAprobar(cobro, { monto: '250.5' }), ADMIN), esValidacion('monto', /entero/));
  assert.equal(estadoDe(db, id), 'pendiente');
  assert.equal(estadoCobro(db, cobro.id).estado, 'pendiente');
  assert.equal(contar(db, "SELECT COUNT(*) AS n FROM auditoria WHERE accion = 'aprobar_comprobante'"), 0);
}));

test('C9: aprobar sin número de operación da error en ese campo', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { id } = subir(db, cobro, dir);
  assert.throws(() => comprobantes.aprobarComprobante(db, id, datosAprobar(cobro, { nro_operacion: '' }), ADMIN), esValidacion('nro_operacion', /obligatorio/));
  assert.throws(() => comprobantes.aprobarComprobante(db, id, datosAprobar(cobro, { nro_operacion: '   ' }), ADMIN), esValidacion('nro_operacion', /obligatorio/));
  assert.equal(estadoDe(db, id), 'pendiente');
  assert.equal(estadoCobro(db, cobro.id).estado, 'pendiente');
}));

test('C10: un número de operación ya aprobado no se acepta otra vez, sin distinguir mayúsculas ni espacios', () => conDir(async (dir) => {
  const db = newDb();
  const cobroA = crearCobro(db, { nombres: 'Estudiante Uno', documento: '5001' });
  const cobroB = crearCobro(db, { nombres: 'Estudiante Dos', documento: '5002' });
  const a = subir(db, cobroA, dir, { nombre: 'a.jpg' });
  comprobantes.aprobarComprobante(db, a.id, datosAprobar(cobroA, { nro_operacion: 'OP 77 abc' }), ADMIN);
  const b = subir(db, cobroB, dir, { nombre: 'b.jpg' });
  assert.throws(
    () => comprobantes.aprobarComprobante(db, b.id, datosAprobar(cobroB, { nro_operacion: '  op   77 ABC ' }), ADMIN),
    esValidacion('nro_operacion', /Ese número de operación ya se usó/)
  );
  assert.equal(estadoDe(db, b.id), 'pendiente');
  assert.equal(estadoCobro(db, cobroB.id).estado, 'pendiente');
}));

test('C11: al aprobar uno, los demás pendientes del mismo cobro se rechazan con el motivo automático', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const uno = subir(db, cobro, dir, { nombre: 'uno.jpg' });
  const dos = subir(db, cobro, dir, { nombre: 'dos.jpg', buffer: archivoPdf() });
  const res = comprobantes.aprobarComprobante(db, uno.id, datosAprobar(cobro), ADMIN);
  assert.deepEqual(res.rechazadosAutomaticos, [dos.id]);
  assert.equal(estadoDe(db, uno.id), 'aprobado');
  const otro = db.prepare('SELECT estado, motivo_rechazo FROM comprobantes WHERE id = ?').get(dos.id);
  assert.equal(otro.estado, 'rechazado');
  assert.equal(otro.motivo_rechazo, comprobantes.MOTIVO_COBRO_PAGADO);
  assert.equal(comprobantes.MOTIVO_COBRO_PAGADO, 'El cobro ya fue pagado');
}));

test('C12: rechazar sin motivo (vacío o solo espacios) da error en el motivo', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { id } = subir(db, cobro, dir);
  assert.throws(() => comprobantes.rechazarComprobante(db, id, '', ADMIN), esValidacion('motivo', /motivo/));
  assert.throws(() => comprobantes.rechazarComprobante(db, id, '   ', ADMIN), esValidacion('motivo', /motivo/));
  assert.equal(estadoDe(db, id), 'pendiente');
}));

test('C13: rechazar con motivo deja el comprobante rechazado, conserva el archivo y el cobro sigue pendiente', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const buffer = archivoJpg(2048);
  const { id } = subir(db, cobro, dir, { buffer });
  const archivo = db.prepare('SELECT archivo FROM comprobantes WHERE id = ?').get(id).archivo;
  comprobantes.rechazarComprobante(db, id, 'El monto no coincide con el extracto', ADMIN);
  const fila = db.prepare('SELECT estado, motivo_rechazo FROM comprobantes WHERE id = ?').get(id);
  assert.equal(fila.estado, 'rechazado');
  assert.equal(fila.motivo_rechazo, 'El monto no coincide con el extracto');
  assert.equal(estadoCobro(db, cobro.id).estado, 'pendiente');
  assert.ok(fs.readFileSync(path.join(dir, archivo)).equals(buffer), 'el archivo rechazado se conserva');
}));

test('C14: un comprobante ya revisado no se puede aprobar ni rechazar otra vez (409)', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const aprobado = subir(db, cobro, dir, { nombre: 'aprobado.jpg' });
  comprobantes.aprobarComprobante(db, aprobado.id, datosAprobar(cobro), ADMIN);
  assert.throws(() => comprobantes.aprobarComprobante(db, aprobado.id, datosAprobar(cobro, { nro_operacion: 'OP-2' }), ADMIN), esError(409));
  assert.throws(() => comprobantes.rechazarComprobante(db, aprobado.id, 'Motivo', ADMIN), esError(409));

  const otro = crearCobro(db, { nombres: 'Estudiante Dos', documento: '1400' });
  const rechazado = subir(db, otro, dir, { nombre: 'rechazado.jpg' });
  comprobantes.rechazarComprobante(db, rechazado.id, 'Ilegible', ADMIN);
  assert.throws(() => comprobantes.rechazarComprobante(db, rechazado.id, 'Otra vez', ADMIN), esError(409));
  assert.throws(() => comprobantes.aprobarComprobante(db, rechazado.id, datosAprobar(otro, { nro_operacion: 'OP-3' }), ADMIN), esError(409));
  assert.equal(estadoDe(db, rechazado.id), 'rechazado');
}));

test('C15: cobro pagado en efectivo con un comprobante pendiente: aprobar da 409 y el cobro no cambia', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { id } = subir(db, cobro, dir);
  payments.registrarPagoManual(db, cobro.id, ADMIN);
  // El pago en efectivo rechaza el comprobante pendiente con el motivo automático (sin revisor).
  const fila = db.prepare('SELECT estado, motivo_rechazo, revisado_por, revisado_at FROM comprobantes WHERE id = ?').get(id);
  assert.equal(fila.estado, 'rechazado');
  assert.equal(fila.motivo_rechazo, comprobantes.MOTIVO_COBRO_PAGADO);
  assert.equal(fila.revisado_por, null);
  assert.ok(fila.revisado_at, 'queda la fecha de la revisión automática');
  // Aprobarlo después da 409 y el cobro no cambia.
  assert.throws(() => comprobantes.aprobarComprobante(db, id, datosAprobar(cobro), ADMIN), esError(409));
  const c = estadoCobro(db, cobro.id);
  assert.equal(c.metodo_pago, 'efectivo');
  // La bandeja no muestra comprobantes de cobros que ya no están pendientes.
  assert.equal(comprobantes.listarPendientes(db).length, 0);
  assert.equal(comprobantes.contarPendientes(db), 0);
}));

test('la aprobación es atómica: si falla la auditoría, nada queda a medias y el intento se puede repetir', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const aprobar = subir(db, cobro, dir, { nombre: 'a.jpg' }).id;
  const otro = subir(db, cobro, dir, { nombre: 'b.jpg', buffer: archivoPng() }).id;
  db.exec("CREATE TRIGGER fallo_auditoria BEFORE INSERT ON auditoria WHEN NEW.accion = 'aprobar_comprobante' BEGIN SELECT RAISE(ABORT, 'fallo forzado en auditoria'); END;");
  assert.throws(() => comprobantes.aprobarComprobante(db, aprobar, datosAprobar(cobro), ADMIN), /fallo forzado en auditoria/);
  assert.equal(estadoDe(db, aprobar), 'pendiente');
  assert.equal(estadoDe(db, otro), 'pendiente', 'el otro comprobante no se rechazó a medias');
  assert.notEqual(estadoCobro(db, cobro.id).metodo_pago, 'comprobante');
  assert.equal(estadoCobro(db, cobro.id).estado, 'pendiente');
  db.exec('DROP TRIGGER fallo_auditoria');
  // Sin restos del intento fallido, el mismo número de operación sí se puede usar.
  comprobantes.aprobarComprobante(db, aprobar, datosAprobar(cobro), ADMIN);
  assert.equal(estadoDe(db, aprobar), 'aprobado');
  assert.equal(estadoDe(db, otro), 'rechazado');
}));

test('si falla la subida, no queda ni comprobante ni archivo en disco', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  db.exec("CREATE TRIGGER fallo_subida BEFORE INSERT ON auditoria WHEN NEW.accion = 'subir_comprobante' BEGIN SELECT RAISE(ABORT, 'fallo forzado en subida'); END;");
  assert.throws(() => subir(db, cobro, dir), /fallo forzado en subida/);
  assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
  assert.deepEqual(archivosEn(dir), []);
}));

test('la bandeja muestra solo pendientes de cobros pendientes, el más antiguo primero', () => conDir(async (dir) => {
  const db = newDb();
  const cobroA = crearCobro(db, { nombres: 'Estudiante Uno', documento: '9001' });
  const cobroB = crearCobro(db, { nombres: 'Estudiante Dos', documento: '9002' });
  const primero = subir(db, cobroA, dir, { nombre: 'primero.jpg' });
  const segundo = subir(db, cobroB, dir, { nombre: 'segundo.jpg' });
  db.prepare("UPDATE comprobantes SET subido_at = '2026-05-01 08:00:00' WHERE id = ?").run(primero.id);
  db.prepare("UPDATE comprobantes SET subido_at = '2026-05-02 08:00:00' WHERE id = ?").run(segundo.id);
  assert.deepEqual(comprobantes.listarPendientes(db).map((r) => r.id), [primero.id, segundo.id]);
  assert.equal(comprobantes.contarPendientes(db), 2);
}));

// ---------- Nombre original y rutas (seguridad) ----------

test('el nombre original malicioso no se usa como ruta: el archivo queda con nombre aleatorio dentro de la carpeta', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const nombre = '<script>alert(1)</script>.png';
  const { id } = subir(db, cobro, dir, { buffer: archivoPng(), nombre });
  const fila = db.prepare('SELECT archivo, nombre_original FROM comprobantes WHERE id = ?').get(id);
  assert.doesNotMatch(fila.archivo, /script|alert|<|>/);
  assert.match(fila.archivo, /^\d{4}-\d{2}\/[0-9a-f]{32}\.png$/);
  const ruta = path.resolve(dir, fila.archivo);
  assert.ok(ruta.startsWith(path.resolve(dir) + path.sep), 'la ruta queda dentro de la carpeta');
  assert.ok(fs.existsSync(ruta));
  assert.equal(fila.nombre_original, nombre, 'el nombre original solo se guarda como texto para mostrar');
}));

test('nombres con ../ y barras invertidas no escriben fuera de la carpeta', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const marca = `escape-${Date.now()}.png`;
  const nombres = [`../../${marca}`, `..\\..\\${marca}`, `/etc/${marca}`];
  const buffers = nombres.map((_, i) => archivoPng(1024 + i));
  const guardados = nombres.map((nombre, i) => subir(db, cobro, dir, { buffer: buffers[i], nombre }));
  for (const [i, g] of guardados.entries()) {
    const fila = db.prepare('SELECT archivo FROM comprobantes WHERE id = ?').get(g.id);
    const ruta = path.resolve(dir, fila.archivo);
    assert.ok(ruta.startsWith(path.resolve(dir) + path.sep), `"${nombres[i]}" queda dentro de la carpeta`);
    assert.ok(fs.readFileSync(ruta).equals(buffers[i]));
  }
  assert.equal(fs.existsSync(path.resolve(dir, '..', marca)), false);
  assert.equal(fs.existsSync(path.resolve(dir, '..', '..', marca)), false);
}));

test('la carpeta de comprobantes de la aplicación no está dentro de public/', () => {
  const publico = path.resolve(config.root, 'public');
  assert.ok(!path.resolve(config.comprobantesDir).startsWith(publico + path.sep));
  assert.ok(!comprobantes.dirComprobantes(config).startsWith(publico + path.sep));
});

// ---------- Auditoría ----------

test('auditoría: subir, aprobar, rechazar, ver y descargar quedan con usuario y sin nombres', () => conDir(async (dir) => {
  const db = newDb();
  const cobroA = crearCobro(db, { nombres: 'Estudiante Uno', documento: '7001' });
  const cobroB = crearCobro(db, { nombres: 'Estudiante Dos', documento: '7002' });
  const a = subir(db, cobroA, dir, { nombre: 'recibo-banco-prueba.jpg' });
  comprobantes.aprobarComprobante(db, a.id, datosAprobar(cobroA), ADMIN);
  const b = subir(db, cobroB, dir, { nombre: 'recibo-banco-prueba.jpg' });
  comprobantes.rechazarComprobante(db, b.id, 'Falta la referencia', ADMIN);
  comprobantes.entregarArchivo(db, a.id, SECRE, { dir });
  comprobantes.entregarArchivo(db, a.id, ADMIN, { dir, descargar: true });

  const registros = db.prepare("SELECT accion, usuario, detalle FROM auditoria WHERE accion LIKE '%comprobante' ORDER BY id").all();
  assert.deepEqual(registros.map((r) => [r.accion, r.usuario]), [
    ['subir_comprobante', 'secretaria'],
    ['aprobar_comprobante', 'admin'],
    ['subir_comprobante', 'secretaria'],
    ['rechazar_comprobante', 'admin'],
    ['ver_comprobante', 'secretaria'],
    ['descargar_comprobante', 'admin'],
  ]);
  for (const r of registros) {
    assert.doesNotMatch(r.detalle || '', /recibo-banco-prueba|Estudiante Uno|Estudiante Dos/, `${r.accion} no guarda nombres`);
  }
}));

test('auditoría: pedir un archivo que ya no está en disco da 404', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { id } = subir(db, cobro, dir);
  const fila = db.prepare('SELECT archivo FROM comprobantes WHERE id = ?').get(id);
  fs.rmSync(path.join(dir, fila.archivo));
  assert.throws(() => comprobantes.entregarArchivo(db, id, SECRE, { dir }), esError(404));
}));

// ---------- Permisos por rol ----------

test('permisos: revisar comprobantes lo tienen admin y secretaria, no el docente', () => {
  assert.equal(can(ADMIN, 'pagos.revisar'), true);
  assert.equal(can(SECRE, 'pagos.revisar'), true);
  assert.equal(can(DOCENTE, 'pagos.revisar'), false);
});

// ---------- Configuración: modo de pago y datos para pagar ----------

function general(extra = {}) {
  return { referencia_edad: 'registro', dia_vencimiento: '10', ...extra };
}

test('configuración: el modo de pago es comprobantes por defecto y solo acepta comprobantes o qr', () => {
  const db = newDb();
  assert.equal(settings.modoPago(db), 'comprobantes');
  assert.throws(() => settings.saveGeneral(db, general({ modo_pago: 'efectivo' }), ADMIN), esValidacion('modo_pago', /Opción no válida/));
  assert.equal(settings.modoPago(db), 'comprobantes');
  settings.saveGeneral(db, general({ modo_pago: 'qr' }), ADMIN);
  assert.equal(settings.modoPago(db), 'qr');
});

test('configuración: los datos para pagar admiten hasta 500 caracteres', () => {
  const db = newDb();
  settings.saveGeneral(db, general({ datos_pago: 'a'.repeat(500) }), ADMIN);
  assert.equal(settings.getConfig(db, 'datos_pago').length, 500);
  assert.throws(() => settings.saveGeneral(db, general({ datos_pago: 'a'.repeat(501) }), ADMIN), esValidacion('datos_pago', /500/));
  assert.equal(settings.getConfig(db, 'datos_pago').length, 500, 'un texto demasiado largo no reemplaza al anterior');
});

test('configuración: si el envío no trae modo de pago ni datos, se conservan los valores actuales', () => {
  const db = newDb();
  settings.saveGeneral(db, general({ modo_pago: 'qr', datos_pago: 'Banco Prueba' }), ADMIN);
  settings.saveGeneral(db, general(), ADMIN);
  assert.equal(settings.modoPago(db), 'qr');
  assert.equal(settings.getConfig(db, 'datos_pago'), 'Banco Prueba');
});

// ---------- HTTP ----------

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

test('subida por HTTP sin token CSRF válido se rechaza con 403 y no guarda nada', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    await sec.token(`/cobros/${cobro.id}`);
    const sinToken = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ buffer: archivoJpg() }) });
    assert.equal(sinToken.status, 403);
    const tokenFalso = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ csrf: 'falso', buffer: archivoJpg() }) });
    assert.equal(tokenFalso.status, 403);
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
    assert.deepEqual(archivosEn(dir), []);
  } finally {
    cerrar(server);
  }
}));

test('subida por HTTP con archivo mayor de 5 MB: 422 con mensaje en español, no 500', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/cobros/${cobro.id}`);
    const r = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ csrf: t, buffer: archivoJpg(5 * MB + 1), nombre: 'grande.jpg' }) });
    assert.equal(r.status, 422);
    assert.match(r.text, /supera el máximo de 5 MB/);
    assert.doesNotMatch(r.text, /Ocurrió un error interno/);
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
    assert.deepEqual(archivosEn(dir), []);
  } finally {
    cerrar(server);
  }
}));

test('subida por HTTP sin archivo: 422 con el mensaje en el campo archivo', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/cobros/${cobro.id}`);
    const r = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ csrf: t }) });
    assert.equal(r.status, 422);
    assert.match(r.text, /Seleccione un archivo/);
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

// ---------- Segunda tanda: número de operación canónico, rechazo automático, tope, migración, HTTP y configuración ----------

test('nº de operación: forma canónica sin ceros a la izquierda, símbolos ni mayúsculas', () => {
  assert.equal(canonizarOperacion('00123456'), '123456');
  assert.equal(canonizarOperacion('0012-3456'), '123456');
  assert.equal(canonizarOperacion(' 0012 3456 '), '123456');
  assert.equal(canonizarOperacion('Café-12'), 'café12');
  assert.equal(canonizarOperacion('CAFÉ-12'), 'café12');
  assert.equal(canonizarOperacion('Ñandú-0 1'), 'ñandú01');
  assert.equal(canonizarOperacion('AB-12'), 'ab12');
  assert.equal(canonizarOperacion('000'), '');
  assert.equal(canonizarOperacion('---'), '');
  assert.equal(canonizarOperacion('   '), '');
  assert.equal(canonizarOperacion(null), '');
  assert.equal(canonizarOperacion(undefined), '');
});

test('nº de operación: formas distintas del mismo número cuentan como repetido', () => conDir(async (dir) => {
  const db = newDb();
  const original = crearCobro(db, { nombres: 'Estudiante Uno', documento: '8001' });
  const otro = crearCobro(db, { nombres: 'Estudiante Dos', documento: '8002' });
  const a = subir(db, original, dir, { nombre: 'a.jpg' });
  const res = comprobantes.aprobarComprobante(db, a.id, datosAprobar(original, { nro_operacion: '00123456' }), ADMIN);
  assert.equal(res.cobroId, original.id);
  const b = subir(db, otro, dir, { nombre: 'b.jpg' });
  for (const variante of ['123456', '0012-3456', ' 0012 3456 ', '00123456']) {
    assert.throws(
      () => comprobantes.aprobarComprobante(db, b.id, datosAprobar(otro, { nro_operacion: variante }), ADMIN),
      esValidacion('nro_operacion', /Ese número de operación ya se usó/),
      `"${variante}" es el mismo número`
    );
  }
  // Mayúsculas y minúsculas mezcladas, en otro cobro.
  const c = crearCobro(db, { nombres: 'Estudiante Tres', documento: '8003' });
  const d = subir(db, c, dir, { nombre: 'd.jpg' });
  comprobantes.aprobarComprobante(db, d.id, datosAprobar(c, { nro_operacion: 'OP-ab12' }), ADMIN);
  const e = subir(db, otro, dir, { nombre: 'e.jpg' });
  assert.throws(
    () => comprobantes.aprobarComprobante(db, e.id, datosAprobar(otro, { nro_operacion: 'op AB12' }), ADMIN),
    esValidacion('nro_operacion', /Ese número de operación ya se usó/)
  );
  assert.equal(estadoDe(db, b.id), 'pendiente');
  assert.equal(estadoDe(db, e.id), 'pendiente');
}));

test('nº de operación: símbolos o solo ceros no son un número válido (ValidationError en el campo)', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { id } = subir(db, cobro, dir);
  for (const malo of ['---', '000', '0 0 0', '  -- ']) {
    assert.throws(
      () => comprobantes.aprobarComprobante(db, id, datosAprobar(cobro, { nro_operacion: malo }), ADMIN),
      esValidacion('nro_operacion', /letras o números/),
      `"${malo}" no es válido`
    );
  }
  assert.equal(estadoDe(db, id), 'pendiente');
}));

test('nº de operación: se guarda el valor original y los números realmente distintos no chocan', () => conDir(async (dir) => {
  const db = newDb();
  const cobros = ['Estudiante Uno', 'Estudiante Dos', 'Estudiante Tres', 'Estudiante Cuatro'].map((n, i) => crearCobro(db, { nombres: n, documento: `85${i}1` }));
  const [c1, c2, c3, c4] = cobros;
  const sube = (c) => subir(db, c, dir, { nombre: `c${c.id}.jpg` }).id;
  const id1 = sube(c1);
  comprobantes.aprobarComprobante(db, id1, datosAprobar(c1, { nro_operacion: '  00.123-456  ' }), ADMIN);
  const guardado = db.prepare('SELECT nro_operacion, nro_operacion_canon FROM comprobantes WHERE id = ?').get(id1);
  assert.equal(guardado.nro_operacion, '00.123-456', 'se guarda como lo escribió quien revisa (sin espacios sobrantes)');
  assert.equal(guardado.nro_operacion_canon, '123456');
  // Números distintos: no chocan.
  comprobantes.aprobarComprobante(db, sube(c2), datosAprobar(c2, { nro_operacion: '123457' }), ADMIN);
  comprobantes.aprobarComprobante(db, sube(c3), datosAprobar(c3, { nro_operacion: '1230' }), ADMIN);
  comprobantes.aprobarComprobante(db, sube(c4), datosAprobar(c4, { nro_operacion: '123' }), ADMIN);
  assert.equal(contar(db, "SELECT COUNT(*) AS n FROM comprobantes WHERE estado = 'aprobado'"), 4);
}));

test('rechazo automático por aviso del banco: el comprobante pendiente queda rechazado y se audita sin nombres', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db, { nombres: 'Estudiante Prueba Banco' });
  const { id } = subir(db, cobro, dir, { nombre: 'recibo-banco-prueba.jpg' });
  const res = payments.procesarNotificacionBanco(db, { evento_id: 'EV-AUTO-1', referencia: cobro.referencia, monto: cobro.monto, pagador_nombre: 'Familiar Prueba' });
  assert.equal(res.resultado, 'aplicado');
  assert.equal(estadoCobro(db, cobro.id).metodo_pago, 'qr');
  const fila = db.prepare('SELECT estado, motivo_rechazo, revisado_por, revisado_at FROM comprobantes WHERE id = ?').get(id);
  assert.equal(fila.estado, 'rechazado');
  assert.equal(fila.motivo_rechazo, comprobantes.MOTIVO_COBRO_PAGADO);
  assert.equal(fila.revisado_por, null, 'no tiene revisor: lo hizo el sistema');
  assert.ok(fila.revisado_at);
  const audit = db.prepare("SELECT usuario, entidad_id, detalle FROM auditoria WHERE accion = 'rechazo_automatico_comprobante'").all();
  assert.deepEqual(audit.map((r) => [r.usuario, r.entidad_id]), [['sistema', String(id)]]);
  assert.doesNotMatch(audit[0].detalle || '', /Estudiante Prueba Banco|recibo-banco-prueba|Familiar Prueba/);
}));

test('rechazo automático al aprobar: el flujo de C11 devuelve rechazadosAutomaticos y deja el motivo', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const uno = subir(db, cobro, dir, { nombre: 'uno.jpg' });
  const dos = subir(db, cobro, dir, { nombre: 'dos.jpg', buffer: archivoPng() });
  const res = comprobantes.aprobarComprobante(db, uno.id, datosAprobar(cobro), ADMIN);
  assert.deepEqual(res.rechazadosAutomaticos, [dos.id]);
  const otro = db.prepare('SELECT estado, motivo_rechazo, revisado_por FROM comprobantes WHERE id = ?').get(dos.id);
  assert.deepEqual([otro.estado, otro.motivo_rechazo, otro.revisado_por], ['rechazado', comprobantes.MOTIVO_COBRO_PAGADO, null]);
}));

test('marcarPagado sobre un cobro ya pagado: 409 y no pisa la fecha de pago ni el método', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  payments.registrarPagoManual(db, cobro.id, ADMIN);
  const antes = db.prepare('SELECT pagado_at, metodo_pago, pagado_monto FROM cobros WHERE id = ?').get(cobro.id);
  assert.throws(() => tx(db, () => payments.marcarPagado(db, cobro, { monto: cobro.monto + 5, metodo: 'qr' })), esError(409));
  const despues = db.prepare('SELECT pagado_at, metodo_pago, pagado_monto FROM cobros WHERE id = ?').get(cobro.id);
  assert.deepEqual(despues, antes);
}));

test('tope: 10 pendientes se aceptan, el 11.º se rechaza sin dejar archivo, y al revisar uno vuelve a caber', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  assert.equal(comprobantes.MAX_PENDIENTES_POR_COBRO, 10);
  const ids = [];
  for (let i = 0; i < 10; i += 1) ids.push(subir(db, cobro, dir, { nombre: `p${i}.jpg`, buffer: archivoJpg(1024 + i) }).id);
  assert.equal(archivosEn(dir).length, 10);
  assert.throws(
    () => subir(db, cobro, dir, { nombre: 'once.jpg', buffer: archivoJpg(4096) }),
    esValidacion('archivo', /demasiados comprobantes pendientes/)
  );
  assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 10);
  assert.equal(archivosEn(dir).length, 10, 'el rechazo por tope no deja archivo en disco');
  comprobantes.rechazarComprobante(db, ids[0], 'Ilegible', ADMIN);
  const nuevo = subir(db, cobro, dir, { nombre: 'nuevo.jpg', buffer: archivoJpg(8192) });
  assert.equal(estadoDe(db, nuevo.id), 'pendiente');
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

test('índice único de respaldo: dos comprobantes aprobados con la misma forma canónica no caben', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const insertar = (canon) => db.prepare(`
    INSERT INTO comprobantes (cobro_id, archivo, nombre_original, mime, tamano, sha256, subido_at, estado, nro_operacion, nro_operacion_canon)
    VALUES (?, ?, 'x.jpg', 'image/jpeg', 10, 'abc', '2026-05-01 10:00:00', 'aprobado', ?, ?)
  `).run(cobro.id, `2026-05/${canon}.jpg`, 'OP', canon);
  insertar('123456');
  assert.throws(() => insertar('123456'), /UNIQUE/);
  // Un pendiente con el mismo número no choca con el índice (solo cuentan los aprobados).
  db.prepare(`INSERT INTO comprobantes (cobro_id, archivo, nombre_original, mime, tamano, sha256, subido_at, estado, nro_operacion, nro_operacion_canon)
    VALUES (?, 'x.jpg', 'x.jpg', 'image/jpeg', 10, 'abc', '2026-05-01 10:00:00', 'pendiente', 'OP', '123456')`).run(cobro.id);
  assert.equal(contar(db, "SELECT COUNT(*) AS n FROM comprobantes WHERE nro_operacion_canon = '123456'"), 2);
}));

test('migración: una base con la tabla antigua gana la columna canónica y el índice nuevo; reabrirla no falla', () => conDir(async (dir) => {
  const file = path.join(dir, 'antigua.db');
  const raw = new DatabaseSync(file);
  raw.exec(`
    CREATE TABLE comprobantes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, cobro_id INTEGER NOT NULL, archivo TEXT NOT NULL, nombre_original TEXT NOT NULL,
      mime TEXT NOT NULL, tamano INTEGER NOT NULL, sha256 TEXT NOT NULL, origen TEXT NOT NULL DEFAULT 'secretaria',
      subido_por INTEGER, subido_at TEXT NOT NULL, monto INTEGER, fecha_pago TEXT, nro_operacion TEXT, nota TEXT,
      estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','aprobado','rechazado')),
      motivo_rechazo TEXT, revisado_por INTEGER, revisado_at TEXT
    );
    CREATE UNIQUE INDEX idx_comprobantes_operacion_aprobada ON comprobantes(nro_operacion) WHERE estado = 'aprobado';
    INSERT INTO comprobantes (cobro_id, archivo, nombre_original, mime, tamano, sha256, subido_at, estado, nro_operacion)
      VALUES (1, '2026-05/x.jpg', 'x.jpg', 'image/jpeg', 10, 'abc', '2026-05-01 10:00:00', 'aprobado', '00 123-456');
  `);
  raw.close();

  const db = openDatabase(file);
  const columnas = db.prepare('PRAGMA table_info(comprobantes)').all().map((c) => c.name);
  assert.ok(columnas.includes('nro_operacion_canon'));
  assert.equal(db.prepare('SELECT nro_operacion_canon FROM comprobantes WHERE id = 1').get().nro_operacion_canon, '123456');
  const indices = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'comprobantes'").all().map((i) => i.name);
  assert.ok(indices.includes('idx_comprobantes_operacion_canon_aprobada'));
  assert.ok(!indices.includes('idx_comprobantes_operacion_aprobada'), 'el índice viejo se quita');
  db.close();

  // Segunda apertura: la migración ya está hecha y no falla.
  const otra = openDatabase(file);
  assert.equal(otra.prepare('SELECT nro_operacion_canon FROM comprobantes WHERE id = 1').get().nro_operacion_canon, '123456');
  otra.close();
}));

test('pagar por efectivo no deja comprobantes pendientes huérfanos y la bandeja y el contador bajan', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  subir(db, cobro, dir, { nombre: 'a.jpg' });
  subir(db, cobro, dir, { nombre: 'b.jpg', buffer: archivoPng() });
  assert.equal(comprobantes.contarPendientes(db), 2);
  payments.registrarPagoManual(db, cobro.id, ADMIN);
  assert.equal(contar(db, "SELECT COUNT(*) AS n FROM comprobantes WHERE estado = 'pendiente'"), 0);
  assert.equal(comprobantes.contarPendientes(db), 0);
  assert.equal(comprobantes.listarPendientes(db).length, 0);
  assert.deepEqual(comprobantes.listarPorCobro(db, cobro.id).map((c) => c.estado), ['rechazado', 'rechazado']);
}));

test('_csrf anidado o no textual se rechaza con 403 (nunca 500)', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { id } = subir(db, cobro, dir);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/comprobantes/${id}`);
    const anidado = await sec.req('POST', `/comprobantes/${id}/rechazar`, { texto: `_csrf[a]=${t}&motivo=Prueba` });
    assert.equal(anidado.status, 403);
    const lista = await sec.req('POST', `/comprobantes/${id}/rechazar`, { texto: `_csrf[]=${t}&motivo=Prueba` });
    assert.equal(lista.status, 403);
    const multiAnidado = subida({ buffer: archivoJpg(), nombre: 'x.jpg' });
    multiAnidado.append('_csrf[a]', t);
    const mp = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: multiAnidado });
    assert.equal(mp.status, 403);
    assert.equal(estadoDe(db, id), 'pendiente');
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 1);
  } finally {
    cerrar(server);
  }
}));

test('multipart: sin _csrf (ni antes ni después del archivo) da 403 y no se guarda nada', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    await sec.token(`/cobros/${cobro.id}`);
    const r = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ buffer: archivoJpg() }) });
    assert.equal(r.status, 403);
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
    assert.deepEqual(archivosEn(dir), []);
  } finally {
    cerrar(server);
  }
}));

// El token se valida con todo el cuerpo ya leído: el orden entre archivo y _csrf no cambia el resultado.
test('multipart: con el archivo primero y el _csrf válido después, el comprobante se crea (302)', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/cobros/${cobro.id}`);
    const fd = new FormData();
    fd.append('archivo', new Blob([archivoJpg()], { type: 'image/jpeg' }), 'x.jpg');
    fd.append('_csrf', t);
    const r = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: fd });
    assert.equal(r.status, 302);
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 1);
    assert.equal(archivosEn(dir).length, 1);
  } finally {
    cerrar(server);
  }
}));

test('multipart: un _csrf inválido (antes o después del archivo) da 403 y no queda archivo ni fila', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    await sec.token(`/cobros/${cobro.id}`);
    const antes = new FormData();
    antes.append('_csrf', 'falso');
    antes.append('archivo', new Blob([archivoJpg()], { type: 'image/jpeg' }), 'x.jpg');
    const despues = new FormData();
    despues.append('archivo', new Blob([archivoJpg()], { type: 'image/jpeg' }), 'y.jpg');
    despues.append('_csrf', 'falso');
    for (const fd of [antes, despues]) {
      const r = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: fd });
      assert.equal(r.status, 403);
    }
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
    assert.deepEqual(archivosEn(dir), []);
  } finally {
    cerrar(server);
  }
}));

test('multipart: dos archivos, o un archivo con otro nombre de campo, dan 422 (no 500) y no guardan nada', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/cobros/${cobro.id}`);
    const dos = subida({ csrf: t, buffer: archivoJpg(), nombre: 'a.jpg' });
    dos.append('archivo', new Blob([archivoPng()], { type: 'image/png' }), 'b.png');
    const r1 = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: dos });
    assert.equal(r1.status, 422);

    const otroCampo = new FormData();
    otroCampo.append('_csrf', t);
    otroCampo.append('otro', new Blob([archivoJpg()], { type: 'image/jpeg' }), 'c.jpg');
    const r2 = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: otroCampo });
    assert.equal(r2.status, 422);
    assert.match(r2.text, /Envíe un solo archivo/);
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
    assert.deepEqual(archivosEn(dir), []);
  } finally {
    cerrar(server);
  }
}));

// Dos archivos: multer emite LIMIT_FILE_COUNT (files: 1), que mensajeDeSubida no traduce.
test('multipart: con dos archivos, el mensaje es «Envíe un solo archivo»', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/cobros/${cobro.id}`);
    const dos = subida({ csrf: t, buffer: archivoJpg(), nombre: 'a.jpg' });
    dos.append('archivo', new Blob([archivoPng()], { type: 'image/png' }), 'b.png');
    const r = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: dos });
    assert.equal(r.status, 422);
    assert.match(r.text, /Envíe un solo archivo/);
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

test('docente: la subida sin permiso no ejecuta multer, así que un archivo de 6 MB da 403 y no 422', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const docente = cliente(base);
    await docente.entrar('docente');
    const t = await docente.token('/estudiantes');
    const r = await docente.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ csrf: t, buffer: archivoJpg(6 * MB), nombre: 'grande.jpg' }) });
    assert.equal(r.status, 403);
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
    assert.deepEqual(archivosEn(dir), []);
  } finally {
    cerrar(server);
  }
}));

test('configuración de la carpeta: absoluta, igual desde cualquier cwd, y con base :memory: cae en data/comprobantes', () => {
  assert.ok(path.isAbsolute(config.comprobantesDir));
  const script = (env) => {
    const code = `process.stdout.write(require(${JSON.stringify(path.join(config.root, 'src', 'config.js'))}).comprobantesDir)`;
    const e = { ...process.env, COMPROBANTES_DIR: '', ...env };
    const r = spawnSync(process.execPath, ['-e', code], { cwd: os.tmpdir(), env: e, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  assert.equal(script({ LUCKY_DB: ':memory:' }), path.join(config.root, 'data', 'comprobantes'));
  assert.equal(script({ LUCKY_DB: 'file:prueba.db' }), path.join(config.root, 'data', 'comprobantes'));
  const otra = path.join(os.tmpdir(), 'lucky-base-prueba', 'lucky.db');
  assert.equal(script({ LUCKY_DB: otra }), path.join(path.dirname(otra), 'comprobantes'));
});
