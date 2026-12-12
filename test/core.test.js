'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db');
const { classify, ageOn, referenceDate, todayISO } = require('../src/categories');
const { getCategories, updateCategory } = require('../src/services/settings');
const students = require('../src/services/students');
const tutores = require('../src/services/tutores');
const billing = require('../src/services/billing');
const payments = require('../src/services/payments');
const { hashPassword, verifyPassword, can } = require('../src/auth');
const { ValidationError } = require('../src/errors');

const ADMIN = { id: 1, username: 'admin', rol: 'admin' };
const CAT = (db) => getCategories(db);

// Fecha de nacimiento que da exactamente `age` años hoy.
function birthForAge(age) {
  const t = new Date();
  return `${t.getFullYear() - age}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

function newDb() {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO usuarios (username, nombre, password_hash, rol, created_at) VALUES ('admin','Admin','x','admin', '2026-01-01')").run();
  return db;
}

function studentInput(overrides = {}) {
  return {
    nombres: 'Ana Pérez Quispe',
    fecha_nacimiento: birthForAge(9),
    contacto_emergencia_nombre: 'Juan Pérez',
    contacto_emergencia_celular: '71234567',
    consentimiento: 'on',
    ...overrides,
  };
}

function tutorInput(overrides = {}) {
  return { nombre: 'María Quispe', celular: '71111111', parentesco: 'madre', ...overrides };
}

// ---------- Categorías y edad ----------

test('asigna ODI 1, 2 y 3 según la edad', () => {
  const db = newDb();
  const cats = CAT(db);
  assert.equal(classify(birthForAge(4), todayISO(), cats).categoria.codigo, 'ODI 1');
  assert.equal(classify(birthForAge(7), todayISO(), cats).categoria.codigo, 'ODI 1');
  assert.equal(classify(birthForAge(8), todayISO(), cats).categoria.codigo, 'ODI 2');
  assert.equal(classify(birthForAge(12), todayISO(), cats).categoria.codigo, 'ODI 2');
  assert.equal(classify(birthForAge(13), todayISO(), cats).categoria.codigo, 'ODI 3');
  assert.equal(classify(birthForAge(16), todayISO(), cats).categoria.codigo, 'ODI 3');
});

test('fuera de rango: menores de 4 y mayores de 16 no tienen categoría', () => {
  const db = newDb();
  const cats = CAT(db);
  assert.equal(classify(birthForAge(3), todayISO(), cats).categoria, null);
  assert.equal(classify(birthForAge(17), todayISO(), cats).categoria, null);
});

test('el cumpleaños cambia la edad solo el día que corresponde', () => {
  // Nació el 15 de junio de 2018. Al 1 de enero de 2026 tiene 7; al 15 de junio, 8.
  assert.equal(ageOn('2018-06-15', '2026-01-01'), 7);
  assert.equal(ageOn('2018-06-15', '2026-06-14'), 7);
  assert.equal(ageOn('2018-06-15', '2026-06-15'), 8);
});

test('la fecha de referencia puede ser el inicio del año', () => {
  assert.equal(referenceDate('inicio_anio', '2026-12-09'), '2026-01-01');
  assert.equal(referenceDate('registro', '2026-12-09'), '2026-12-09');
});

// ---------- Registro de estudiantes ----------

test('registra un estudiante y crea su tutor responsable', () => {
  const db = newDb();
  const id = students.createStudent(db, studentInput(), tutorInput(), ADMIN);
  const row = students.getStudentRow(db, id);
  assert.equal(row.categoria_codigo, 'ODI 2');
  assert.equal(row.categoria_manual, 0);
  const { tutores: lista } = students.getStudentDetail(db, id);
  assert.equal(lista.length, 1);
  assert.equal(lista[0].responsable_pago, 1);
});

test('rechaza edades fuera de rango con mensaje claro', () => {
  const db = newDb();
  assert.throws(
    () => students.createStudent(db, studentInput({ fecha_nacimiento: birthForAge(2) }), tutorInput(), ADMIN),
    (err) => err instanceof ValidationError && /fuera del rango de 4 a 16/.test(err.errors.fecha_nacimiento)
  );
});

test('exige consentimiento del tutor y un tutor con celular', () => {
  const db = newDb();
  assert.throws(
    () => students.createStudent(db, studentInput({ consentimiento: undefined }), tutorInput(), ADMIN),
    (err) => err.errors.consentimiento !== undefined
  );
  assert.throws(
    () => students.createStudent(db, studentInput(), tutorInput({ celular: 'abc' }), ADMIN),
    (err) => err.errors.t_celular !== undefined
  );
});

test('no permite documentos duplicados', () => {
  const db = newDb();
  students.createStudent(db, studentInput({ documento: '1234567' }), tutorInput(), ADMIN);
  assert.throws(
    () => students.createStudent(db, studentInput({ nombres: 'Otro Niño', documento: '1234567' }), tutorInput(), ADMIN),
    (err) => err.errors.documento !== undefined
  );
});

test('solo quien tiene permiso puede corregir la categoría, y la corrección se mantiene', () => {
  const db = newDb();
  const id = students.createStudent(db, studentInput(), tutorInput(), ADMIN);
  students.updateStudent(db, id, { ...studentInput(), categoria_codigo: 'ODI 3' }, ADMIN, { canOverride: true });
  let row = students.getStudentRow(db, id);
  assert.equal(row.categoria_codigo, 'ODI 3');
  assert.equal(row.categoria_manual, 1);

  // Una secretaria edita otros datos: la corrección manual no debe borrarse.
  students.updateStudent(db, id, studentInput({ colegio_curso: '3ro' }), ADMIN, { canOverride: false });
  row = students.getStudentRow(db, id);
  assert.equal(row.categoria_codigo, 'ODI 3');
  assert.equal(row.categoria_manual, 1);
});

test('los rangos de categoría son configurables y no pueden cruzarse', () => {
  const db = newDb();
  assert.throws(
    () => updateCategory(db, 'ODI 1', { edad_min: 4, edad_max: 8, monto_base: 250 }, ADMIN),
    (err) => err instanceof ValidationError && /ODI 2/.test(err.errors.edad_min)
  );
  updateCategory(db, 'ODI 1', { edad_min: 4, edad_max: 7, monto_base: 300 }, ADMIN);
  assert.equal(CAT(db).find((c) => c.codigo === 'ODI 1').monto_base, 300);
});

// ---------- Tutores ----------

test('no se puede quitar el último tutor del estudiante', () => {
  const db = newDb();
  const id = students.createStudent(db, studentInput(), tutorInput(), ADMIN);
  const tutorId = students.getStudentDetail(db, id).tutores[0].id;
  assert.throws(() => tutores.unlinkTutor(db, id, tutorId, ADMIN), /último tutor/);
});

test('solo hay un responsable de pago por estudiante', () => {
  const db = newDb();
  const id = students.createStudent(db, studentInput(), tutorInput(), ADMIN);
  const otro = tutores.insertTutor(db, { nombre: 'Pedro Quispe', celular: '72222222', documento: null, correo: null }, ADMIN);
  tutores.linkTutor(db, id, otro, { parentesco: 'padre', responsable: true }, ADMIN);
  const responsables = students.getStudentDetail(db, id).tutores.filter((t) => t.responsable_pago);
  assert.equal(responsables.length, 1);
  assert.equal(responsables[0].nombre, 'Pedro Quispe');
});

// ---------- Cobros ----------

test('genera un cobro por estudiante activo, sin duplicar al repetir', () => {
  const db = newDb();
  students.createStudent(db, studentInput(), tutorInput(), ADMIN);
  students.createStudent(db, studentInput({ nombres: 'Luis Mamani', documento: '555' }), tutorInput(), ADMIN);
  const periodo = '2026-03';
  assert.deepEqual(billing.generarCobros(db, periodo, ADMIN), { creados: 2, omitidos: 0 });
  assert.deepEqual(billing.generarCobros(db, periodo, ADMIN), { creados: 0, omitidos: 2 });
  const cobros = billing.listCobros(db, periodo);
  assert.equal(cobros.length, 2);
  assert.equal(cobros[0].vencimiento, '2026-03-10');
});

test('aplica el descuento del estudiante al monto mensual', () => {
  assert.equal(billing.montoMensual(250, 0), 250);
  assert.equal(billing.montoMensual(250, 20), 200);
  assert.equal(billing.montoMensual(300, 50), 150);
});

test('un descuento que no da monto exacto se redondea a Bs enteros', () => {
  assert.equal(billing.montoMensual(250, 33), 168); // 167,5 se redondea a 168
  assert.equal(billing.montoMensual(250, 10), 225);
  assert.equal(Number.isInteger(billing.montoMensual(250, 33)), true);
});

test('la referencia del cobro es única por estudiante y mes', () => {
  assert.equal(billing.referenciaCobro('2026-03', 42), 'LKY202603000042');
  assert.notEqual(billing.referenciaCobro('2026-03', 42), billing.referenciaCobro('2026-04', 42));
});

// ---------- Aviso del banco ----------

function cobroDePrueba(db) {
  const id = students.createStudent(db, studentInput(), tutorInput(), ADMIN);
  billing.generarCobros(db, '2026-05', ADMIN);
  return db.prepare('SELECT * FROM cobros WHERE estudiante_id = ? AND periodo = ?').get(id, '2026-05');
}

test('aplica el pago una sola vez aunque el banco envíe el aviso dos veces', () => {
  const db = newDb();
  const cobro = cobroDePrueba(db);
  const aviso = { evento_id: 'EV-1', referencia: cobro.referencia, monto: cobro.monto, banco_ref: 'MOV-1', pagador_nombre: 'Madre de la alumna' };
  assert.equal(payments.procesarNotificacionBanco(db, aviso).resultado, 'aplicado');
  assert.equal(payments.procesarNotificacionBanco(db, aviso).resultado, 'duplicado');
  const pagado = db.prepare('SELECT estado, metodo_pago FROM cobros WHERE id = ?').get(cobro.id);
  assert.equal(pagado.estado, 'pagado');
  assert.equal(pagado.metodo_pago, 'qr');
});

test('no aplica un aviso con monto distinto y lo deja para revisión', () => {
  const db = newDb();
  const cobro = cobroDePrueba(db);
  const res = payments.procesarNotificacionBanco(db, { evento_id: 'EV-2', referencia: cobro.referencia, monto: cobro.monto + 1 });
  assert.equal(res.resultado, 'monto_no_coincide');
  assert.equal(db.prepare('SELECT estado FROM cobros WHERE id = ?').get(cobro.id).estado, 'pendiente');
  assert.equal(payments.listarNotificaciones(db).length, 1);
});

test('avisos con referencia desconocida o cobro ya pagado no cambian nada', () => {
  const db = newDb();
  const cobro = cobroDePrueba(db);
  assert.equal(payments.procesarNotificacionBanco(db, { evento_id: 'EV-3', referencia: 'NO-EXISTE', monto: 100 }).resultado, 'referencia_desconocida');
  payments.procesarNotificacionBanco(db, { evento_id: 'EV-4', referencia: cobro.referencia, monto: cobro.monto });
  assert.equal(payments.procesarNotificacionBanco(db, { evento_id: 'EV-5', referencia: cobro.referencia, monto: cobro.monto }).resultado, 'ya_pagado');
});

test('el pago en efectivo marca el cobro y no se puede repetir', () => {
  const db = newDb();
  const cobro = cobroDePrueba(db);
  payments.registrarPagoManual(db, cobro.id, ADMIN);
  assert.equal(db.prepare('SELECT metodo_pago FROM cobros WHERE id = ?').get(cobro.id).metodo_pago, 'efectivo');
  assert.throws(() => payments.registrarPagoManual(db, cobro.id, ADMIN), /no está pendiente/);
});

// ---------- Seguridad ----------

test('la contraseña se guarda con hash y se verifica correctamente', () => {
  const h = hashPassword('clave-segura-123');
  assert.ok(!h.includes('clave-segura-123'));
  assert.equal(verifyPassword('clave-segura-123', h), true);
  assert.equal(verifyPassword('otra', h), false);
});

test('los permisos por rol: el docente solo consulta', () => {
  assert.equal(can({ rol: 'docente' }, 'estudiantes.ver'), true);
  assert.equal(can({ rol: 'docente' }, 'estudiantes.editar'), false);
  assert.equal(can({ rol: 'docente' }, 'cobros.gestionar'), false);
  assert.equal(can({ rol: 'secretaria' }, 'configuracion.editar'), false);
  assert.equal(can({ rol: 'admin' }, 'configuracion.editar'), true);
});
