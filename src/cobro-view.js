'use strict';

const QRCode = require('qrcode');
const billing = require('./services/billing');
const comprobantes = require('./services/comprobantes');
const { getConfig, modoPago } = require('./services/settings');

// Texto para copiar y pegar en WhatsApp. No lleva el nombre del estudiante ni del tutor:
// sale de la academia hacia la familia (regla 17 de la spec de comprobantes).
function textoParaPagar(cobro, datosPago) {
  const lineas = [
    `Lucky Academia de Inglés · Mensualidad ${cobro.periodo}`,
    `Monto: Bs ${cobro.monto}`,
    `Vence: ${cobro.vencimiento}`,
    `Referencia: ${cobro.referencia}`,
    '',
  ];
  if (datosPago) lineas.push('Datos para pagar:', datosPago, '');
  lineas.push(
    `Por favor escriba la referencia ${cobro.referencia} en la glosa de la transferencia y envíenos el comprobante (foto o PDF).`
  );
  return lineas.join('\n');
}

// Página de un cobro. La usan GET /cobros/:id y la subida de comprobantes cuando hay errores que mostrar.
async function renderCobroDetalle(req, res, id, { status = 200, errors = {} } = {}) {
  const db = req.app.locals.db;
  const { cobro, qrs } = billing.getCobro(db, id);
  const modo = modoPago(db);
  // Con modo_pago = comprobantes no se muestra el QR vigente ni se ofrece generarlo; el historial sí se conserva.
  const ultimo = modo === 'qr' ? qrs.find((q) => q.estado === 'generado') : null;
  const qrSvg = ultimo ? await QRCode.toString(ultimo.payload, { type: 'svg', margin: 1, width: 240 }) : null;
  const datosPago = getConfig(db, 'datos_pago') || '';
  const puedeRevisar = res.locals.can('pagos.revisar');
  res.status(status).render('cobro_detalle', {
    title: `Cobro ${cobro.referencia}`,
    cobro,
    qrs,
    qrSvg,
    modo,
    datosPago,
    textoPago: textoParaPagar(cobro, datosPago),
    comprobantes: puedeRevisar ? comprobantes.listarPorCobro(db, id) : [],
    errors,
  });
}

module.exports = { renderCobroDetalle, textoParaPagar };
