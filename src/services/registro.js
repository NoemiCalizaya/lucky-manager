'use strict';

const crypto = require('node:crypto');
const { insertRow, nowLocal } = require('../db');
const { audit } = require('../audit');
const { ValidationError, NotFoundError, AppError } = require('../errors');
const students = require('./students');
const tutores = require('./tutores');

const clean = (v) => (typeof v === 'string' ? v.trim() : '');

function sumarDias(dias) {
  return nowLocal(new Date(Date.now() + dias * 24 * 60 * 60 * 1000));
}

// ---------- Enlaces ----------

function crearEnlace(db, { etiqueta, dias }, user) {
  const label = clean(etiqueta);
  const d = Number(dias);
  const errors = {};
  if (!label) errors.etiqueta = 'Escriba una etiqueta, por ejemplo «Inscripciones enero 2027».';
  if (!Number.isInteger(d) || d < 1 || d > 365) errors.dias = 'La vigencia debe ser entre 1 y 365 días.';
  if (Object.keys(errors).length) throw new ValidationError(errors);

  // 24 bytes aleatorios: no se puede adivinar el enlace.
  const token = crypto.randomBytes(24).toString('base64url');
  const id = insertRow(db, 'enlaces_registro', {
    token, etiqueta: label, activo: 1, expira_at: sumarDias(d), created_by: user.id, created_at: nowLocal(),
  });
  audit(db, user, 'crear_enlace_registro', 'enlace', id, { dias: d });
  return id;
}

// Devuelve el enlace si sigue activo y no venció; si no, null.
function enlaceVigente(db, token) {
  const e = db.prepare('SELECT * FROM enlaces_registro WHERE token = ?').get(String(token || ''));
  if (!e || !e.activo || e.expira_at <= nowLocal()) return null;
  return e;
}

function listarEnlaces(db) {
  const ahora = nowLocal();
  return db.prepare(`
    SELECT e.*, (SELECT COUNT(*) FROM solicitudes_registro s WHERE s.enlace_id = e.id) AS solicitudes
    FROM enlaces_registro e ORDER BY e.id DESC
  `).all().map((e) => ({ ...e, vigente: Boolean(e.activo) && e.expira_at > ahora }));
}

function getEnlace(db, id) {
  const e = db.prepare('SELECT * FROM enlaces_registro WHERE id = ?').get(id);
  if (!e) throw new NotFoundError('Enlace');
  return e;
}

function desactivarEnlace(db, id, user) {
  getEnlace(db, id);
  db.prepare('UPDATE enlaces_registro SET activo = 0 WHERE id = ?').run(id);
  audit(db, user, 'desactivar_enlace_registro', 'enlace', id);
}

// ---------- Solicitudes públicas ----------

// Valida el formulario del padre. No guarda nada en estudiantes ni en tutores.
function enviarSolicitud(db, token, body) {
  const enlace = enlaceVigente(db, token);
  if (!enlace) throw new AppError('Este enlace de registro no está disponible. Pida uno nuevo en la academia.', 410);

  // canOverride=false: el público nunca elige la categoría; la asigna la edad.
  const { values, errors, consentimiento } = students.validateStudent(db, body, { isNew: true, canOverride: false });
  if (!consentimiento) errors.consentimiento = 'Se requiere la autorización del padre, madre o tutor.';

  const tutorCheck = tutores.validateTutor({
    nombre: body.t_nombre, documento: body.t_documento, celular: body.t_celular, correo: body.t_correo,
  });
  for (const [campo, msg] of Object.entries(tutorCheck.errors)) errors[`t_${campo}`] = msg;
  const parentesco = clean(body.t_parentesco);
  if (!parentesco) errors.t_parentesco = 'Indique el parentesco.';

  if (Object.keys(errors).length) throw new ValidationError(errors);

  const datos = {
    estudiante: {
      nombres: values.nombres,
      fecha_nacimiento: values.fecha_nacimiento,
      documento: values.documento,
      colegio_curso: values.colegio_curso,
      nivel_ingles: values.nivel_ingles,
      alergias_medicas: values.alergias_medicas,
      contacto_emergencia_nombre: values.contacto_emergencia_nombre,
      contacto_emergencia_celular: values.contacto_emergencia_celular,
    },
    tutor: tutorCheck.values,
    parentesco,
    consentimiento_at: nowLocal(),
  };

  return insertRow(db, 'solicitudes_registro', {
    enlace_id: enlace.id,
    nombres: values.nombres,
    fecha_nacimiento: values.fecha_nacimiento,
    categoria_codigo: values.categoria_codigo,
    datos: JSON.stringify(datos),
    estado: 'pendiente',
    created_at: nowLocal(),
  });
}

function listarSolicitudes(db, estado = 'pendiente') {
  return db.prepare(`
    SELECT s.id, s.nombres, s.fecha_nacimiento, s.categoria_codigo, s.estado, s.created_at, s.estudiante_id,
      e.etiqueta AS enlace
    FROM solicitudes_registro s LEFT JOIN enlaces_registro e ON e.id = s.enlace_id
    WHERE s.estado = ? ORDER BY s.id DESC LIMIT 300
  `).all(estado);
}

function getSolicitud(db, id) {
  const s = db.prepare('SELECT * FROM solicitudes_registro WHERE id = ?').get(id);
  if (!s) throw new NotFoundError('Solicitud');
  return { ...s, datos: JSON.parse(s.datos) };
}

// Aprobar crea el estudiante y su tutor con las mismas reglas de un registro normal.
function aprobarSolicitud(db, id, user, { categoria_codigo = '', canOverride = false } = {}) {
  const s = getSolicitud(db, id);
  if (s.estado !== 'pendiente') throw new AppError('Esta solicitud ya fue revisada.', 409);

  const input = {
    ...s.datos.estudiante,
    categoria_codigo,
    consentimiento: 'on', // se registró al enviar el formulario (datos.consentimiento_at)
  };
  const tutorInput = { ...s.datos.tutor, parentesco: s.datos.parentesco };

  // createStudent ya es transaccional; la marca de la solicitud se escribe después.
  const estudianteId = students.createStudent(db, input, tutorInput, user, { canOverride });
  db.prepare("UPDATE solicitudes_registro SET estado = 'aprobada', estudiante_id = ?, revisado_by = ?, revisado_at = ? WHERE id = ?")
    .run(estudianteId, user.id, nowLocal(), id);
  audit(db, user, 'aprobar_solicitud', 'solicitud', id, { estudiante_id: estudianteId });
  return estudianteId;
}

function rechazarSolicitud(db, id, motivo, user) {
  const s = getSolicitud(db, id);
  if (s.estado !== 'pendiente') throw new AppError('Esta solicitud ya fue revisada.', 409);
  const texto = clean(motivo);
  if (!texto) throw new ValidationError({ motivo: 'Indique el motivo del rechazo.' });
  db.prepare("UPDATE solicitudes_registro SET estado = 'rechazada', motivo_rechazo = ?, revisado_by = ?, revisado_at = ? WHERE id = ?")
    .run(texto, user.id, nowLocal(), id);
  audit(db, user, 'rechazar_solicitud', 'solicitud', id);
}

module.exports = {
  crearEnlace,
  enlaceVigente,
  listarEnlaces,
  getEnlace,
  desactivarEnlace,
  enviarSolicitud,
  listarSolicitudes,
  getSolicitud,
  aprobarSolicitud,
  rechazarSolicitud,
};
