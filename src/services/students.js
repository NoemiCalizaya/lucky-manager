'use strict';

const { tx, insertRow, updateRow, nowLocal } = require('../db');
const { audit } = require('../audit');
const { ValidationError, NotFoundError } = require('../errors');
const { classify, parseISODate, referenceDate, todayISO, ageOn } = require('../categories');
const { getCategories, getConfig, ageLimits } = require('./settings');
const tutores = require('./tutores');

const NIVELES = ['ninguno', 'basico', 'intermedio'];
const PHONE = /^\+?[0-9 ]{6,20}$/;
const clean = (v) => (typeof v === 'string' ? v.trim() : '');

function referenceISO(db) {
  return referenceDate(getConfig(db, 'referencia_edad'), todayISO());
}

// Convierte el formulario en valores de la tabla. Campos de tutor llevan prefijo t_ en el formulario.
function readStudentInput(input) {
  return {
    nombres: clean(input.nombres),
    fecha_nacimiento: clean(input.fecha_nacimiento),
    documento: clean(input.documento) || null,
    colegio_curso: clean(input.colegio_curso) || null,
    nivel_ingles: clean(input.nivel_ingles) || null,
    alergias_medicas: clean(input.alergias_medicas) || null,
    contacto_emergencia_nombre: clean(input.contacto_emergencia_nombre),
    contacto_emergencia_celular: clean(input.contacto_emergencia_celular),
    descuento_pct: Number(clean(String(input.descuento_pct ?? '0')) || '0'),
    estado: input.estado === 'retirado' ? 'retirado' : 'activo',
  };
}

// Valida y calcula la categoría ODI. Devuelve { values, errors }.
function validateStudent(db, input, { existingId = null, isNew = false, canOverride = false }) {
  const values = readStudentInput(input);
  const errors = {};
  const categories = getCategories(db);

  if (values.nombres.length < 3) errors.nombres = 'Escriba nombres y apellidos.';

  if (!parseISODate(values.fecha_nacimiento)) {
    errors.fecha_nacimiento = 'Fecha de nacimiento no válida.';
  } else {
    const { age, categoria } = classify(values.fecha_nacimiento, referenceISO(db), categories);
    const { min, max } = ageLimits(categories);
    if (age < min || age > max || !categoria) {
      errors.fecha_nacimiento = `La edad calculada (${age} años) está fuera del rango de ${min} a ${max} años.`;
    } else {
      values.categoria_codigo = categoria.codigo;
      values.categoria_manual = 0;
    }
  }

  // Corrección manual de la categoría (propuesta sección 3.2): solo quien tiene permiso.
  if (canOverride && input.categoria_codigo) {
    const elegida = categories.find((c) => c.codigo === input.categoria_codigo);
    if (!elegida) {
      errors.categoria_codigo = 'Categoría no válida.';
    } else if (elegida.codigo !== values.categoria_codigo) {
      values.categoria_codigo = elegida.codigo;
      values.categoria_manual = 1;
    }
  }

  if (values.documento) {
    if (values.documento.length > 30) errors.documento = 'Documento demasiado largo.';
    const dup = db.prepare('SELECT id FROM estudiantes WHERE documento = ? AND id IS NOT ?').get(values.documento, existingId);
    if (dup) errors.documento = 'Ya existe un estudiante con ese documento.';
  }
  if (values.nivel_ingles && !NIVELES.includes(values.nivel_ingles)) errors.nivel_ingles = 'Nivel no válido.';
  if (!Number.isInteger(values.descuento_pct) || values.descuento_pct < 0 || values.descuento_pct > 100) {
    errors.descuento_pct = 'El descuento debe ser un número entre 0 y 100.';
  }
  if (!values.contacto_emergencia_nombre) errors.contacto_emergencia_nombre = 'Obligatorio.';
  if (!PHONE.test(values.contacto_emergencia_celular)) errors.contacto_emergencia_celular = 'Celular no válido.';

  return { values, errors, consentimiento: isNew ? input.consentimiento === 'on' || input.consentimiento === true : null };
}

function getStudentRow(db, id) {
  return db.prepare('SELECT * FROM estudiantes WHERE id = ?').get(id) || null;
}

function createStudent(db, input, tutorInput, user, { canOverride = false } = {}) {
  const { values, errors, consentimiento } = validateStudent(db, input, { isNew: true, canOverride });
  if (!consentimiento) errors.consentimiento = 'Se requiere la autorización del padre, madre o tutor.';

  const tutorCheck = tutores.validateTutor(tutorInput);
  for (const [campo, msg] of Object.entries(tutorCheck.errors)) errors[`t_${campo}`] = msg;
  const parentesco = clean(tutorInput.parentesco);
  if (!parentesco) errors.t_parentesco = 'Indique el parentesco.';

  if (Object.keys(errors).length) throw new ValidationError(errors);

  return tx(db, () => {
    const now = nowLocal();
    const id = insertRow(db, 'estudiantes', {
      ...values,
      consentimiento_at: now,
      created_by: user ? user.id : null,
      created_at: now,
      updated_at: now,
    });
    const tutorId = tutores.insertTutor(db, tutorCheck.values, user);
    db.prepare('INSERT INTO estudiante_tutor (estudiante_id, tutor_id, parentesco, responsable_pago) VALUES (?, ?, ?, 1)')
      .run(id, tutorId, parentesco);
    audit(db, user, 'crear', 'estudiante', id, { categoria: values.categoria_codigo, manual: values.categoria_manual });
    return id;
  });
}

function updateStudent(db, id, input, user, { canOverride = false } = {}) {
  const existing = getStudentRow(db, id);
  if (!existing) throw new NotFoundError('Estudiante');

  const { values, errors } = validateStudent(db, input, { existingId: id, canOverride });
  if (Object.keys(errors).length) throw new ValidationError(errors);

  // Quien no puede corregir categorías no debe borrar una corrección hecha por admin.
  if (!canOverride && existing.categoria_manual) {
    values.categoria_codigo = existing.categoria_codigo;
    values.categoria_manual = 1;
  }

  const cambios = Object.keys(values).filter((k) => String(existing[k] ?? '') !== String(values[k] ?? ''));
  tx(db, () => {
    updateRow(db, 'estudiantes', 'id', id, { ...values, updated_at: nowLocal() });
    audit(db, user, 'editar', 'estudiante', id, { campos: cambios });
  });
}

// Filtros comunes para pantalla y exportación. periodo sirve para mostrar el estado de pago del mes.
function queryStudents(db, { categoria = '', q = '', estado = '', periodo, page = 1, pageSize = 25, paginate = true }) {
  const where = [];
  const filterParams = [];
  if (categoria) {
    where.push('e.categoria_codigo = ?');
    filterParams.push(categoria);
  }
  if (estado === 'activo' || estado === 'retirado') {
    where.push('e.estado = ?');
    filterParams.push(estado);
  }
  if (q) {
    where.push('(e.nombres LIKE ? OR e.documento LIKE ?)');
    filterParams.push(`%${q}%`, `%${q}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const total = db.prepare(`SELECT COUNT(*) AS n FROM estudiantes e ${whereSql}`).get(...filterParams).n;

  const tutorCol = (campo) => `(SELECT t.${campo} FROM estudiante_tutor et JOIN tutores t ON t.id = et.tutor_id
    WHERE et.estudiante_id = e.id ORDER BY et.responsable_pago DESC, t.id LIMIT 1)`;
  const sql = `
    SELECT e.id, e.nombres, e.fecha_nacimiento, e.documento, e.categoria_codigo, e.categoria_manual, e.estado,
      ${tutorCol('nombre')} AS tutor_nombre,
      ${tutorCol('celular')} AS tutor_celular,
      (SELECT c.estado FROM cobros c WHERE c.estudiante_id = e.id AND c.periodo = ?) AS pago_mes
    FROM estudiantes e ${whereSql}
    ORDER BY e.nombres
  `;
  const params = [periodo, ...filterParams];
  let rows;
  if (paginate) {
    rows = db.prepare(`${sql} LIMIT ? OFFSET ?`).all(...params, pageSize, (page - 1) * pageSize);
  } else {
    rows = db.prepare(sql).all(...params);
  }
  const hoy = todayISO();
  rows = rows.map((r) => ({ ...r, edad: ageOn(r.fecha_nacimiento, hoy) }));
  return { rows, total, pageSize, page };
}

function getStudentDetail(db, id) {
  const student = getStudentRow(db, id);
  if (!student) throw new NotFoundError('Estudiante');
  const tutorList = db.prepare(`
    SELECT t.id, t.nombre, t.documento, t.celular, t.correo, et.parentesco, et.responsable_pago
    FROM estudiante_tutor et JOIN tutores t ON t.id = et.tutor_id
    WHERE et.estudiante_id = ? ORDER BY et.responsable_pago DESC, t.nombre
  `).all(id);
  const cobros = db.prepare('SELECT * FROM cobros WHERE estudiante_id = ? ORDER BY periodo DESC LIMIT 12').all(id);
  return { student, tutores: tutorList, cobros };
}

module.exports = {
  createStudent,
  updateStudent,
  queryStudents,
  getStudentDetail,
  getStudentRow,
  validateStudent,
  readStudentInput,
};
