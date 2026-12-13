'use strict';

// Reglas: configuración de pagos, número de operación, tope, índice único y migración.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { openDatabase, canonizarOperacion } = require('../src/db');
const { DatabaseSync } = require('node:sqlite');
const settings = require('../src/services/settings');
const comprobantes = require('../src/services/comprobantes');
const {
  ADMIN,
  newDb,
  conDir,
  archivosEn,
  archivoJpg,
  crearCobro,
  subir,
  estadoDe,
  contar,
  datosAprobar,
  esValidacion,
} = require('./ayudas-comprobantes');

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
