'use strict';

// Revisión de comprobantes (C7 a C15), rechazo automático, auditoría y permisos.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tx } = require('../src/db');
const { can } = require('../src/auth');
const payments = require('../src/services/payments');
const comprobantes = require('../src/services/comprobantes');
const {
  ADMIN,
  SECRE,
  DOCENTE,
  newDb,
  conDir,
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
} = require('./ayudas-comprobantes');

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

test('permisos: revisar comprobantes lo tienen admin y secretaria, no el docente', () => {
  assert.equal(can(ADMIN, 'pagos.revisar'), true);
  assert.equal(can(SECRE, 'pagos.revisar'), true);
  assert.equal(can(DOCENTE, 'pagos.revisar'), false);
});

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
