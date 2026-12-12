'use strict';

const { nowLocal } = require('./db');

// Registra quién hizo qué. No guardar datos sensibles (alergias, documentos) en detail: solo nombres de campos.
function audit(db, user, accion, entidad, entidadId = null, detail = null) {
  db.prepare(
    'INSERT INTO auditoria (usuario_id, usuario, accion, entidad, entidad_id, detalle, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    user ? user.id : null,
    user ? user.username : 'sistema',
    accion,
    entidad,
    entidadId == null ? null : String(entidadId),
    detail ? JSON.stringify(detail) : null,
    nowLocal()
  );
}

module.exports = { audit };
