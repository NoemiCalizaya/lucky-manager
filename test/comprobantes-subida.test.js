'use strict';

// Subida de comprobantes (C1 a C6), nombres de archivo y carpeta privada.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const config = require('../src/config');
const payments = require('../src/services/payments');
const comprobantes = require('../src/services/comprobantes');
const {
  ADMIN,
  SECRE,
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
  esError,
  esValidacion,
} = require('./ayudas-comprobantes');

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

test('si falla la subida, no queda ni comprobante ni archivo en disco', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  db.exec("CREATE TRIGGER fallo_subida BEFORE INSERT ON auditoria WHEN NEW.accion = 'subir_comprobante' BEGIN SELECT RAISE(ABORT, 'fallo forzado en subida'); END;");
  assert.throws(() => subir(db, cobro, dir), /fallo forzado en subida/);
  assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
  assert.deepEqual(archivosEn(dir), []);
}));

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
