'use strict';

const { tx, updateRow, DEFAULT_CONFIG } = require('../db');
const { audit } = require('../audit');
const { AppError, ValidationError } = require('../errors');
const { classify, referenceDate, todayISO } = require('../categories');

function getCategories(db) {
  return db.prepare('SELECT * FROM categorias ORDER BY edad_min, codigo').all();
}

function getConfig(db, clave) {
  const row = db.prepare('SELECT valor FROM configuracion WHERE clave = ?').get(clave);
  return row ? row.valor : DEFAULT_CONFIG[clave];
}

function setConfig(db, clave, valor) {
  db.prepare('INSERT OR REPLACE INTO configuracion (clave, valor) VALUES (?, ?)').run(clave, String(valor));
}

// Edad mínima y máxima admitidas por el conjunto de categorías actual.
function ageLimits(categories) {
  return {
    min: Math.min(...categories.map((c) => c.edad_min)),
    max: Math.max(...categories.map((c) => c.edad_max)),
  };
}

function updateCategory(db, codigo, input, user) {
  const existing = db.prepare('SELECT * FROM categorias WHERE codigo = ?').get(codigo);
  if (!existing) throw new AppError('Categoría no encontrada.', 404);

  const edad_min = Number(input.edad_min);
  const edad_max = Number(input.edad_max);
  const monto_base = Number(input.monto_base);
  const errors = {};
  if (!Number.isInteger(edad_min) || edad_min < 1 || edad_min > 99) errors.edad_min = 'Edad mínima no válida.';
  if (!Number.isInteger(edad_max) || edad_max < 1 || edad_max > 99) errors.edad_max = 'Edad máxima no válida.';
  if (!errors.edad_min && !errors.edad_max && edad_min > edad_max) errors.edad_max = 'La edad máxima debe ser mayor o igual a la mínima.';
  if (!Number.isInteger(monto_base) || monto_base < 0) errors.monto_base = 'Monto no válido.';

  if (!Object.keys(errors).length) {
    // Dos categorías con rangos que se cruzan harían ambigua la asignación automática.
    const others = getCategories(db).filter((c) => c.codigo !== codigo);
    const overlap = others.find((c) => edad_min <= c.edad_max && edad_max >= c.edad_min);
    if (overlap) errors.edad_min = `El rango se cruza con ${overlap.codigo}.`;
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);

  const changes = { edad_min, edad_max, monto_base };
  updateRow(db, 'categorias', 'codigo', codigo, changes);
  audit(db, user, 'editar', 'categoria', codigo, { antes: { edad_min: existing.edad_min, edad_max: existing.edad_max, monto_base: existing.monto_base }, despues: changes });
}

const MODOS_PAGO = ['comprobantes', 'qr'];
const MAX_DATOS_PAGO = 500;

function saveGeneral(db, input, user) {
  const modo = input.referencia_edad;
  const dia = Number(input.dia_vencimiento);
  const errors = {};
  if (!['registro', 'inicio_anio'].includes(modo)) errors.referencia_edad = 'Opción no válida.';
  if (!Number.isInteger(dia) || dia < 1 || dia > 28) errors.dia_vencimiento = 'Use un día entre 1 y 28.';

  // Modo de pago y datos para pagar: si el campo no viene en el envío, se conserva el valor actual.
  const cambios = { referencia_edad: modo, dia_vencimiento: dia };
  if (input.modo_pago !== undefined) {
    if (!MODOS_PAGO.includes(input.modo_pago)) errors.modo_pago = 'Opción no válida.';
    else cambios.modo_pago = input.modo_pago;
  }
  if (input.datos_pago !== undefined) {
    const datos = String(input.datos_pago).replace(/\r\n/g, '\n').trim();
    if (datos.length > MAX_DATOS_PAGO) errors.datos_pago = `Use como máximo ${MAX_DATOS_PAGO} caracteres.`;
    else cambios.datos_pago = datos;
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);

  tx(db, () => {
    for (const [clave, valor] of Object.entries(cambios)) setConfig(db, clave, valor);
    // En auditoría no se copia el texto libre de datos_pago, solo su largo.
    const detalle = { ...cambios };
    if ('datos_pago' in detalle) detalle.datos_pago = `(${detalle.datos_pago.length} caracteres)`;
    audit(db, user, 'editar', 'configuracion', null, detalle);
  });
}

// 'comprobantes' (predeterminado): el pago se confirma con un comprobante revisado por una persona.
// 'qr': se activan Generar QR y el aviso del banco.
function modoPago(db) {
  return getConfig(db, 'modo_pago') === 'qr' ? 'qr' : 'comprobantes';
}

// Reasigna la categoría automática de los estudiantes (los corregidos a mano no se tocan).
function recalculateCategories(db, user) {
  const categories = getCategories(db);
  const ref = referenceDate(getConfig(db, 'referencia_edad'), todayISO());
  const students = db.prepare('SELECT id, fecha_nacimiento, categoria_codigo FROM estudiantes WHERE categoria_manual = 0').all();
  let actualizados = 0;
  let fueraDeRango = 0;
  tx(db, () => {
    for (const s of students) {
      const { categoria } = classify(s.fecha_nacimiento, ref, categories);
      if (!categoria) {
        fueraDeRango += 1;
        continue;
      }
      if (categoria.codigo !== s.categoria_codigo) {
        db.prepare('UPDATE estudiantes SET categoria_codigo = ? WHERE id = ?').run(categoria.codigo, s.id);
        actualizados += 1;
      }
    }
    audit(db, user, 'recalcular_categorias', 'estudiante', null, { actualizados, fueraDeRango });
  });
  return { actualizados, fueraDeRango };
}

module.exports = {
  getCategories,
  getConfig,
  setConfig,
  ageLimits,
  updateCategory,
  saveGeneral,
  modoPago,
  MODOS_PAGO,
  MAX_DATOS_PAGO,
  recalculateCategories,
};
