'use strict';

const { tx, insertRow, nowLocal } = require('../db');
const { audit } = require('../audit');
const { ValidationError, NotFoundError, AppError } = require('../errors');

// Marca un cobro como pagado. Debe llamarse dentro de tx().
function marcarPagado(db, cobro, { monto, metodo, bancoRef = null, pagadorNombre = null, pagadorCuenta = null }) {
  db.prepare(`
    UPDATE cobros SET estado = 'pagado', metodo_pago = ?, pagado_at = ?, pagado_monto = ?
    WHERE id = ? AND estado = 'pendiente'
  `).run(metodo, nowLocal(), monto, cobro.id);
  db.prepare("UPDATE pagos_qr SET estado = 'pagado' WHERE cobro_id = ? AND estado = 'generado'").run(cobro.id);
  return { bancoRef, pagadorNombre, pagadorCuenta };
}

// Procesa un aviso de pago del banco. Es idempotente: el mismo evento_id no se aplica dos veces.
// Resultados posibles: aplicado, duplicado, ya_pagado, anulado, monto_no_coincide, referencia_desconocida.
function procesarNotificacionBanco(db, payload) {
  const eventoId = String(payload.evento_id || '').trim();
  const referencia = String(payload.referencia || '').trim();
  const monto = Number(payload.monto);
  const bancoRef = payload.banco_ref ? String(payload.banco_ref).trim() : null;
  const errors = {};
  if (!eventoId) errors.evento_id = 'Falta evento_id.';
  if (!referencia) errors.referencia = 'Falta referencia.';
  if (!Number.isInteger(monto) || monto <= 0) errors.monto = 'Monto no válido.';
  if (Object.keys(errors).length) throw new ValidationError(errors);

  return tx(db, () => {
    const previo = db.prepare('SELECT resultado FROM notificaciones_banco WHERE evento_id = ?').get(eventoId);
    if (previo) return { resultado: 'duplicado', evento_id: eventoId };

    // Mismo movimiento del banco con otro evento: también es duplicado.
    if (bancoRef) {
      const mismoMovimiento = db.prepare("SELECT id FROM notificaciones_banco WHERE banco_ref = ? AND resultado = 'aplicado'").get(bancoRef);
      if (mismoMovimiento) return registrar(db, { eventoId, referencia, monto, bancoRef, payload, resultado: 'duplicado' });
    }

    const cobro = db.prepare('SELECT * FROM cobros WHERE referencia = ?').get(referencia);
    let resultado;
    if (!cobro) resultado = 'referencia_desconocida';
    else if (cobro.estado === 'pagado') resultado = 'ya_pagado';
    else if (cobro.estado === 'anulado') resultado = 'anulado';
    else if (cobro.monto !== monto) resultado = 'monto_no_coincide';
    else resultado = 'aplicado';

    if (resultado === 'aplicado') {
      marcarPagado(db, cobro, {
        monto,
        metodo: 'qr',
        bancoRef,
        pagadorNombre: payload.pagador_nombre || null,
        pagadorCuenta: payload.pagador_cuenta || null,
      });
    }
    audit(db, null, 'aviso_banco', 'cobro', cobro ? cobro.id : null, { evento_id: eventoId, resultado });
    return registrar(db, { eventoId, referencia, monto, bancoRef, payload, resultado, cobroId: cobro ? cobro.id : null });
  });
}

function registrar(db, { eventoId, referencia, monto, bancoRef, payload, resultado, cobroId = null }) {
  // El nombre y la cuenta del pagador se guardan solo como dato adicional, nunca para vincular el pago.
  insertRow(db, 'notificaciones_banco', {
    evento_id: eventoId,
    referencia,
    monto,
    banco_ref: bancoRef,
    pagador_nombre: payload.pagador_nombre || null,
    pagador_cuenta: payload.pagador_cuenta || null,
    resultado,
    payload: JSON.stringify(payload),
    recibido_at: nowLocal(),
  });
  return { resultado, evento_id: eventoId, cobro_id: cobroId };
}

// Pago en efectivo o transferencia registrado por la secretaría.
function registrarPagoManual(db, cobroId, user) {
  const cobro = db.prepare('SELECT * FROM cobros WHERE id = ?').get(cobroId);
  if (!cobro) throw new NotFoundError('Cobro');
  if (cobro.estado !== 'pendiente') throw new AppError('Este cobro no está pendiente.', 409);
  tx(db, () => {
    marcarPagado(db, cobro, { monto: cobro.monto, metodo: 'efectivo' });
    audit(db, user, 'pago_manual', 'cobro', cobroId, { monto: cobro.monto });
  });
}

function listarNotificaciones(db, { soloRevisar = true } = {}) {
  const where = soloRevisar ? "WHERE resultado != 'aplicado' AND resultado != 'duplicado'" : '';
  return db.prepare(`SELECT * FROM notificaciones_banco ${where} ORDER BY id DESC LIMIT 200`).all();
}

module.exports = {
  procesarNotificacionBanco,
  registrarPagoManual,
  listarNotificaciones,
};
