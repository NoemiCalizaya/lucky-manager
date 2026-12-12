'use strict';

const { tx, insertRow, nowLocal } = require('../db');
const { audit } = require('../audit');
const { AppError, NotFoundError } = require('../errors');
const { pad, isValidPeriod, daysInMonth } = require('../categories');
const { getConfig } = require('./settings');

// Referencia única por estudiante y mes. Es la clave que vincula el pago del banco con el cobro,
// sin depender del nombre de quien paga (puede ser la madre, el padre o un familiar).
function referenciaCobro(periodo, estudianteId) {
  return `LKY${periodo.replace('-', '')}${String(estudianteId).padStart(6, '0')}`;
}

// Monto mensual = monto base de la categoría menos el descuento (familiar o beca) del estudiante.
function montoMensual(montoBase, descuentoPct) {
  return Math.round((montoBase * (100 - descuentoPct)) / 100);
}

// Crea un cobro por cada estudiante activo que aún no lo tenga para ese mes.
function generarCobros(db, periodo, user) {
  if (!isValidPeriod(periodo)) throw new AppError('Periodo no válido (use el formato AAAA-MM).', 400);
  const dia = Math.min(Number(getConfig(db, 'dia_vencimiento')), daysInMonth(periodo));
  const vencimiento = `${periodo}-${pad(dia)}`;

  const estudiantes = db.prepare(`
    SELECT e.id, e.categoria_codigo, e.descuento_pct, c.monto_base
    FROM estudiantes e JOIN categorias c ON c.codigo = e.categoria_codigo
    WHERE e.estado = 'activo'
  `).all();

  let creados = 0;
  let omitidos = 0;
  tx(db, () => {
    const ins = db.prepare(`
      INSERT OR IGNORE INTO cobros (estudiante_id, periodo, categoria_codigo, monto, vencimiento, referencia)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const e of estudiantes) {
      const res = ins.run(
        e.id,
        periodo,
        e.categoria_codigo,
        montoMensual(e.monto_base, e.descuento_pct),
        vencimiento,
        referenciaCobro(periodo, e.id)
      );
      if (res.changes) creados += 1;
      else omitidos += 1;
    }
    audit(db, user, 'generar_cobros', 'periodo', periodo, { creados, omitidos });
  });
  return { creados, omitidos };
}

function listCobros(db, periodo, estado = '') {
  const filtro = estado ? 'AND c.estado = ?' : '';
  const params = estado ? [periodo, estado] : [periodo];
  return db.prepare(`
    SELECT c.*, e.nombres, e.estado AS estado_estudiante
    FROM cobros c JOIN estudiantes e ON e.id = c.estudiante_id
    WHERE c.periodo = ? ${filtro}
    ORDER BY e.nombres
  `).all(...params);
}

function getCobro(db, id) {
  const cobro = db.prepare(`
    SELECT c.*, e.nombres, e.estado AS estado_estudiante
    FROM cobros c JOIN estudiantes e ON e.id = c.estudiante_id WHERE c.id = ?
  `).get(id);
  if (!cobro) throw new NotFoundError('Cobro');
  const qrs = db.prepare('SELECT * FROM pagos_qr WHERE cobro_id = ? ORDER BY id DESC').all(id);
  return { cobro, qrs };
}

// Genera (o reutiliza) el QR del cobro. Nunca se envía el nombre del estudiante al proveedor externo.
async function generarQr(db, cobroId, provider, user) {
  const { cobro } = getCobro(db, cobroId);
  if (cobro.estado !== 'pendiente') throw new AppError('Solo se genera QR para cobros pendientes.', 409);

  const existente = db.prepare("SELECT * FROM pagos_qr WHERE cobro_id = ? AND estado = 'generado' ORDER BY id DESC LIMIT 1").get(cobroId);
  if (existente) return existente;

  const qr = await provider.createQr({
    referencia: cobro.referencia,
    monto: cobro.monto,
    glosa: `Mensualidad ${cobro.periodo}`,
  });
  const id = insertRow(db, 'pagos_qr', {
    cobro_id: cobroId,
    proveedor: provider.name,
    qr_externo_id: qr.externalId,
    payload: qr.payload,
    monto: cobro.monto,
    estado: 'generado',
    created_at: nowLocal(),
  });
  audit(db, user, 'generar_qr', 'cobro', cobroId, { proveedor: provider.name });
  return db.prepare('SELECT * FROM pagos_qr WHERE id = ?').get(id);
}

// Resumen del periodo para reportes y morosos (vencidos y sin pagar).
function reporte(db, periodo, hoy = todayFromDate()) {
  const resumen = db.prepare(`
    SELECT
      COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN estado = 'pagado' THEN 1 ELSE 0 END), 0) AS pagados,
      COALESCE(SUM(CASE WHEN estado = 'pendiente' THEN 1 ELSE 0 END), 0) AS pendientes,
      COALESCE(SUM(CASE WHEN estado = 'pagado' THEN COALESCE(pagado_monto, monto) ELSE 0 END), 0) AS cobrado,
      COALESCE(SUM(CASE WHEN estado = 'pendiente' THEN monto ELSE 0 END), 0) AS por_cobrar
    FROM cobros WHERE periodo = ? AND estado != 'anulado'
  `).get(periodo);

  const ingresosPorCategoria = db.prepare(`
    SELECT categoria_codigo, COUNT(*) AS pagos, COALESCE(SUM(COALESCE(pagado_monto, monto)), 0) AS monto
    FROM cobros WHERE periodo = ? AND estado = 'pagado'
    GROUP BY categoria_codigo ORDER BY categoria_codigo
  `).all(periodo);

  const morosos = db.prepare(`
    SELECT c.id, c.periodo, c.monto, c.vencimiento, e.nombres, c.categoria_codigo,
      t.nombre AS tutor, t.celular AS tutor_celular
    FROM cobros c
    JOIN estudiantes e ON e.id = c.estudiante_id
    LEFT JOIN estudiante_tutor et ON et.estudiante_id = e.id AND et.responsable_pago = 1
    LEFT JOIN tutores t ON t.id = et.tutor_id
    WHERE c.estado = 'pendiente' AND c.vencimiento < ?
    ORDER BY c.vencimiento, e.nombres
  `).all(hoy);

  const estudiantesPorCategoria = db.prepare(`
    SELECT c.codigo, c.nombre, COUNT(e.id) AS total
    FROM categorias c
    LEFT JOIN estudiantes e ON e.categoria_codigo = c.codigo AND e.estado = 'activo'
    GROUP BY c.codigo ORDER BY c.edad_min, c.codigo
  `).all();

  return { resumen, ingresosPorCategoria, morosos, estudiantesPorCategoria };
}

function todayFromDate(now = new Date()) {
  return nowLocal(now).slice(0, 10);
}

module.exports = {
  referenciaCobro,
  montoMensual,
  generarCobros,
  listCobros,
  getCobro,
  generarQr,
  reporte,
};
