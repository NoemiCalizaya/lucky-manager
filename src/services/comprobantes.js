'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { tx, insertRow, updateRow, nowLocal, canonizarOperacion } = require('../db');
const { audit } = require('../audit');
const { AppError, ValidationError, NotFoundError } = require('../errors');
const { marcarPagado, MOTIVO_COBRO_PAGADO } = require('./payments');

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_NOMBRE = 200;
const MAX_NOTA = 500;
const MAX_MOTIVO = 500;
const MAX_NRO_OPERACION = 60;
const MAX_PENDIENTES_POR_COBRO = 10;

// Carpeta privada de los comprobantes. Nunca está dentro de public/.
function dirComprobantes(cfg) {
  return (cfg && cfg.comprobantesDir) || path.join(__dirname, '..', '..', 'data', 'comprobantes');
}

// Detecta el tipo REAL por la firma (primeros bytes), sin fiarse de la extensión ni del tipo que declare el navegador.
function detectarTipo(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { mime: 'image/jpeg', ext: '.jpg' };
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: '.png' };
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', ext: '.pdf' };
  return null;
}

// El nombre original solo se muestra (escapado en las vistas); nunca se usa como ruta ni en cabeceras.
function limpiarNombre(nombre) {
  const limpio = String(nombre || '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (limpio || 'comprobante').slice(0, MAX_NOMBRE);
}

function getCobroOrThrow(db, cobroId) {
  const cobro = db.prepare('SELECT * FROM cobros WHERE id = ?').get(cobroId);
  if (!cobro) throw new NotFoundError('Cobro');
  return cobro;
}

// Sube un comprobante a un cobro pendiente. No cambia el estado del cobro.
// archivo: { buffer, originalname }. Devuelve { id, repetidos } con los comprobantes que tienen la misma huella
// (de cualquier cobro): sirve para avisar a quien revisa, no bloquea la subida.
function subirComprobante(db, { cobroId, archivo, user = null, origen = 'secretaria', dir }) {
  const cobro = getCobroOrThrow(db, cobroId);
  if (cobro.estado !== 'pendiente') throw new AppError('Solo se pueden subir comprobantes a un cobro pendiente.', 409);
  if (!['secretaria', 'tutor'].includes(origen)) throw new AppError('Origen no válido.', 400);

  const pendientes = db.prepare("SELECT COUNT(*) AS n FROM comprobantes WHERE cobro_id = ? AND estado = 'pendiente'").get(cobro.id).n;
  if (pendientes >= MAX_PENDIENTES_POR_COBRO) {
    throw new ValidationError({ archivo: 'Este cobro ya tiene demasiados comprobantes pendientes. Revíselos primero.' });
  }

  const buffer = archivo && archivo.buffer;
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new ValidationError({ archivo: 'Seleccione un archivo (foto JPG, PNG o PDF).' });
  if (buffer.length > MAX_BYTES) throw new ValidationError({ archivo: 'El archivo supera el máximo de 5 MB.' });
  const tipo = detectarTipo(buffer);
  if (!tipo) throw new ValidationError({ archivo: 'Tipo de archivo no permitido. Solo se aceptan fotos JPG, PNG o PDF.' });

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const subidoAt = nowLocal();
  const carpeta = subidoAt.slice(0, 7); // AAAA-MM
  const relativa = `${carpeta}/${crypto.randomBytes(16).toString('hex')}${tipo.ext}`;
  const raiz = dir || dirComprobantes();
  const destino = path.join(raiz, ...relativa.split('/'));

  // Solo el usuario del servidor puede leer la carpeta y los archivos (los comprobantes son datos sensibles).
  fs.mkdirSync(path.dirname(destino), { recursive: true, mode: 0o700 });
  fs.writeFileSync(destino, buffer, { flag: 'wx', mode: 0o600 });
  try {
    return tx(db, () => {
      const repetidos = db.prepare('SELECT id, cobro_id, estado FROM comprobantes WHERE sha256 = ? ORDER BY id').all(sha256);
      const id = insertRow(db, 'comprobantes', {
        cobro_id: cobro.id,
        archivo: relativa,
        nombre_original: limpiarNombre(archivo.originalname),
        mime: tipo.mime,
        tamano: buffer.length,
        sha256,
        origen,
        subido_por: user ? user.id : null,
        subido_at: subidoAt,
        estado: 'pendiente',
      });
      audit(db, user, 'subir_comprobante', 'comprobante', id, { cobro_id: cobro.id, mime: tipo.mime, tamano: buffer.length, repetido: repetidos.length > 0 });
      return { id, repetidos };
    });
  } catch (err) {
    fs.rmSync(destino, { force: true });
    throw err;
  }
}

const SELECT_LISTA = `
  SELECT cm.id, cm.cobro_id, cm.nombre_original, cm.mime, cm.origen, cm.estado, cm.subido_at, cm.motivo_rechazo,
    cm.nro_operacion, cm.revisado_at,
    c.periodo, c.monto AS cobro_monto, c.referencia, c.estado AS cobro_estado, e.nombres
  FROM comprobantes cm
  JOIN cobros c ON c.id = cm.cobro_id
  JOIN estudiantes e ON e.id = c.estudiante_id
`;

// Bandeja de revisión: comprobantes pendientes de cobros que siguen pendientes, el más antiguo primero.
// Si el cobro ya se pagó por otra vía, el comprobante pendiente no se puede revisar (409) y no estorba en la bandeja.
function listarPendientes(db) {
  return db.prepare(`${SELECT_LISTA} WHERE cm.estado = 'pendiente' AND c.estado = 'pendiente' ORDER BY cm.subido_at, cm.id`).all();
}

function contarPendientes(db) {
  return db.prepare(`
    SELECT COUNT(*) AS n FROM comprobantes cm JOIN cobros c ON c.id = cm.cobro_id
    WHERE cm.estado = 'pendiente' AND c.estado = 'pendiente'
  `).get().n;
}

// Historial de comprobantes de un cobro (más reciente primero).
function listarPorCobro(db, cobroId) {
  return db.prepare(`${SELECT_LISTA} WHERE cm.cobro_id = ? ORDER BY cm.id DESC`).all(cobroId);
}

// Un comprobante con su cobro y estudiante, y los otros comprobantes con el mismo archivo (misma huella).
function getComprobante(db, id) {
  const comprobante = db.prepare(`
    SELECT cm.*, us.nombre AS subido_por_nombre, ur.nombre AS revisado_por_nombre
    FROM comprobantes cm
    LEFT JOIN usuarios us ON us.id = cm.subido_por
    LEFT JOIN usuarios ur ON ur.id = cm.revisado_por
    WHERE cm.id = ?
  `).get(id);
  if (!comprobante) throw new NotFoundError('Comprobante');
  const cobro = db.prepare(`
    SELECT c.*, e.nombres, e.estado AS estado_estudiante
    FROM cobros c JOIN estudiantes e ON e.id = c.estudiante_id WHERE c.id = ?
  `).get(comprobante.cobro_id);
  const repetidos = db.prepare(`
    SELECT cm.id, cm.cobro_id, cm.estado, c.periodo, e.nombres
    FROM comprobantes cm JOIN cobros c ON c.id = cm.cobro_id JOIN estudiantes e ON e.id = c.estudiante_id
    WHERE cm.sha256 = ? AND cm.id != ? ORDER BY cm.id
  `).all(comprobante.sha256, id);
  return { comprobante, cobro, repetidos };
}

function validarMonto(valor) {
  const texto = String(valor == null ? '' : valor).trim().replace(',', '.');
  if (!/^\d+(\.0+)?$/.test(texto)) return null;
  return Math.round(Number(texto));
}

function esFechaValida(texto) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
  const d = new Date(`${texto}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === texto;
}

// Quien revisa solo puede revisar un comprobante pendiente de un cobro pendiente (409 en otro caso).
function exigirRevisable(comprobante, cobro) {
  if (comprobante.estado !== 'pendiente') throw new AppError('Este comprobante ya fue revisado.', 409);
  if (cobro.estado !== 'pendiente') throw new AppError('El cobro ya no está pendiente; este comprobante no se puede revisar.', 409);
}

// Aprueba un comprobante: cobro pagado (método comprobante) y los demás pendientes del cobro rechazados, todo en una transacción.
// input: { monto, fecha_pago (opcional, AAAA-MM-DD), nro_operacion, nota (opcional) }.
function aprobarComprobante(db, id, input, user) {
  const datos = input || {};
  return tx(db, () => {
    const comprobante = db.prepare('SELECT * FROM comprobantes WHERE id = ?').get(id);
    if (!comprobante) throw new NotFoundError('Comprobante');
    const cobro = db.prepare('SELECT * FROM cobros WHERE id = ?').get(comprobante.cobro_id);
    exigirRevisable(comprobante, cobro);

    const errors = {};
    const monto = validarMonto(datos.monto);
    if (monto === null) errors.monto = 'Anote el monto que muestra el comprobante (número entero, en Bs).';
    else if (monto !== cobro.monto) errors.monto = `El monto anotado debe ser igual al del cobro (Bs ${cobro.monto}). Si es distinto, rechace el comprobante con un motivo.`;

    // Se guarda tal como lo escribió quien revisa (para mostrarlo) y su forma canónica (para comparar duplicados).
    const nro = String(datos.nro_operacion == null ? '' : datos.nro_operacion).trim().replace(/\s+/g, ' ');
    const nroCanon = canonizarOperacion(nro);
    if (!nro) errors.nro_operacion = 'El número de operación es obligatorio.';
    else if (nro.length > MAX_NRO_OPERACION) errors.nro_operacion = `Use como máximo ${MAX_NRO_OPERACION} caracteres.`;
    else if (!nroCanon) errors.nro_operacion = 'El número de operación debe tener letras o números (no solo ceros o símbolos).';
    else {
      const usado = db.prepare("SELECT id FROM comprobantes WHERE estado = 'aprobado' AND nro_operacion_canon = ?").get(nroCanon);
      if (usado) errors.nro_operacion = 'Ese número de operación ya se usó';
    }

    const fecha = String(datos.fecha_pago == null ? '' : datos.fecha_pago).trim();
    if (fecha && !esFechaValida(fecha)) errors.fecha_pago = 'Fecha no válida (use AAAA-MM-DD).';

    const nota = String(datos.nota == null ? '' : datos.nota).trim();
    if (nota.length > MAX_NOTA) errors.nota = `Use como máximo ${MAX_NOTA} caracteres.`;

    if (Object.keys(errors).length) throw new ValidationError(errors);

    const ahora = nowLocal();
    try {
      updateRow(db, 'comprobantes', 'id', id, {
        estado: 'aprobado', monto, fecha_pago: fecha || null, nro_operacion: nro, nro_operacion_canon: nroCanon, nota: nota || null,
        revisado_por: user ? user.id : null, revisado_at: ahora,
      });
    } catch (err) {
      // Respaldo del índice único parcial (por ejemplo, el mismo número con otra mayúscula/minúscula exacta).
      if (/UNIQUE/i.test(String(err.message))) throw new ValidationError({ nro_operacion: 'Ese número de operación ya se usó' });
      throw err;
    }

    // Este comprobante ya está 'aprobado'; marcarPagado rechaza solos los demás pendientes del cobro.
    const otros = db.prepare("SELECT id FROM comprobantes WHERE cobro_id = ? AND estado = 'pendiente'").all(cobro.id);
    marcarPagado(db, cobro, { monto: cobro.monto, metodo: 'comprobante', bancoRef: nro });
    audit(db, user, 'aprobar_comprobante', 'comprobante', id, {
      cobro_id: cobro.id, nro_operacion: nro, monto: cobro.monto, rechazados_automaticos: otros.map((o) => o.id),
    });
    return { cobroId: cobro.id, rechazadosAutomaticos: otros.map((o) => o.id) };
  });
}

// Rechaza un comprobante con un motivo escrito. El archivo se conserva y el cobro sigue pendiente.
function rechazarComprobante(db, id, motivo, user) {
  return tx(db, () => {
    const comprobante = db.prepare('SELECT * FROM comprobantes WHERE id = ?').get(id);
    if (!comprobante) throw new NotFoundError('Comprobante');
    const cobro = db.prepare('SELECT * FROM cobros WHERE id = ?').get(comprobante.cobro_id);
    exigirRevisable(comprobante, cobro);

    const texto = String(motivo == null ? '' : motivo).trim();
    if (!texto) throw new ValidationError({ motivo: 'Escriba el motivo del rechazo.' });
    if (texto.length > MAX_MOTIVO) throw new ValidationError({ motivo: `Use como máximo ${MAX_MOTIVO} caracteres.` });

    updateRow(db, 'comprobantes', 'id', id, {
      estado: 'rechazado', motivo_rechazo: texto, revisado_por: user ? user.id : null, revisado_at: nowLocal(),
    });
    audit(db, user, 'rechazar_comprobante', 'comprobante', id, { cobro_id: cobro.id });
    return { cobroId: cobro.id };
  });
}

// Prepara la entrega del archivo y deja el rastro en auditoría (ver o descargar).
// Devuelve { ruta, mime, tamano, descarga } con la ruta absoluta dentro de la carpeta privada.
function entregarArchivo(db, id, user, { dir, descargar = false } = {}) {
  const comprobante = db.prepare('SELECT * FROM comprobantes WHERE id = ?').get(id);
  if (!comprobante) throw new NotFoundError('Comprobante');
  const raiz = path.resolve(dir || dirComprobantes());
  const ruta = path.resolve(raiz, ...comprobante.archivo.split('/'));
  // Defensa extra: la ruta guardada nunca debe salir de la carpeta privada.
  if (!ruta.startsWith(raiz + path.sep) || !fs.existsSync(ruta)) throw new NotFoundError('Archivo');
  audit(db, user, descargar ? 'descargar_comprobante' : 'ver_comprobante', 'comprobante', id, { cobro_id: comprobante.cobro_id });
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' }[comprobante.mime] || 'bin';
  return { ruta, mime: comprobante.mime, tamano: comprobante.tamano, nombreDescarga: `comprobante-${comprobante.id}.${ext}` };
}

module.exports = {
  MAX_BYTES,
  MAX_PENDIENTES_POR_COBRO,
  MOTIVO_COBRO_PAGADO,
  dirComprobantes,
  detectarTipo,
  subirComprobante,
  listarPendientes,
  contarPendientes,
  listarPorCobro,
  getComprobante,
  aprobarComprobante,
  rechazarComprobante,
  entregarArchivo,
};
