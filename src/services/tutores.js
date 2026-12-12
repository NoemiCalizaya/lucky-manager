'use strict';

const { tx, insertRow, updateRow, nowLocal } = require('../db');
const { audit } = require('../audit');
const { AppError, ValidationError, NotFoundError } = require('../errors');

const PHONE = /^\+?[0-9 ]{6,20}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (v) => (typeof v === 'string' ? v.trim() : '');

function validateTutor(input) {
  const values = {
    nombre: clean(input.nombre),
    documento: clean(input.documento) || null,
    celular: clean(input.celular),
    correo: clean(input.correo) || null,
  };
  const errors = {};
  if (values.nombre.length < 3) errors.nombre = 'Escriba el nombre del tutor.';
  if (!PHONE.test(values.celular)) errors.celular = 'Celular no válido (entre 6 y 20 dígitos).';
  if (values.correo && !EMAIL.test(values.correo)) errors.correo = 'Correo no válido.';
  return { values, errors };
}

function listTutores(db, q = '') {
  const term = `%${q}%`;
  return db.prepare(`
    SELECT t.*, (SELECT COUNT(*) FROM estudiante_tutor et WHERE et.tutor_id = t.id) AS hijos
    FROM tutores t
    WHERE ? = '' OR t.nombre LIKE ? OR t.celular LIKE ? OR t.documento LIKE ?
    ORDER BY t.nombre
  `).all(q, term, term, term);
}

function getTutor(db, id) {
  const row = db.prepare('SELECT * FROM tutores WHERE id = ?').get(id);
  if (!row) throw new NotFoundError('Tutor');
  return row;
}

function insertTutor(db, values, user) {
  const now = nowLocal();
  const id = insertRow(db, 'tutores', { ...values, created_at: now, updated_at: now });
  audit(db, user, 'crear', 'tutor', id);
  return id;
}

function updateTutor(db, id, input, user) {
  getTutor(db, id);
  const { values, errors } = validateTutor(input);
  if (Object.keys(errors).length) throw new ValidationError(errors);
  updateRow(db, 'tutores', 'id', id, { ...values, updated_at: nowLocal() });
  audit(db, user, 'editar', 'tutor', id);
}

function linkTutor(db, estudianteId, tutorId, { parentesco, responsable }, user) {
  getTutor(db, tutorId);
  if (!clean(parentesco)) throw new ValidationError({ parentesco: 'Indique el parentesco (madre, padre, tío, etc.).' });
  tx(db, () => {
    // Solo puede haber un responsable de pago por estudiante.
    if (responsable) db.prepare('UPDATE estudiante_tutor SET responsable_pago = 0 WHERE estudiante_id = ?').run(estudianteId);
    db.prepare(`
      INSERT INTO estudiante_tutor (estudiante_id, tutor_id, parentesco, responsable_pago) VALUES (?, ?, ?, ?)
      ON CONFLICT (estudiante_id, tutor_id) DO UPDATE SET parentesco = excluded.parentesco, responsable_pago = excluded.responsable_pago
    `).run(estudianteId, tutorId, clean(parentesco), responsable ? 1 : 0);
    audit(db, user, 'vincular_tutor', 'estudiante', estudianteId, { tutor_id: tutorId, responsable: Boolean(responsable) });
  });
}

function unlinkTutor(db, estudianteId, tutorId, user) {
  // Regla de la propuesta: todo estudiante debe conservar al menos un tutor con celular.
  const quedan = db.prepare(`
    SELECT COUNT(*) AS n FROM estudiante_tutor et JOIN tutores t ON t.id = et.tutor_id
    WHERE et.estudiante_id = ? AND et.tutor_id != ? AND t.celular != ''
  `).get(estudianteId, tutorId).n;
  if (quedan === 0) throw new AppError('No se puede quitar el último tutor: el estudiante debe tener al menos un tutor con celular.', 409);
  tx(db, () => {
    db.prepare('DELETE FROM estudiante_tutor WHERE estudiante_id = ? AND tutor_id = ?').run(estudianteId, tutorId);
    audit(db, user, 'desvincular_tutor', 'estudiante', estudianteId, { tutor_id: tutorId });
  });
}

module.exports = {
  validateTutor,
  listTutores,
  getTutor,
  insertTutor,
  updateTutor,
  linkTutor,
  unlinkTutor,
};
