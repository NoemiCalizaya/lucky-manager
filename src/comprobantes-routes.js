'use strict';

const fs = require('node:fs');
const express = require('express');
const multer = require('multer');
const comprobantes = require('./services/comprobantes');
const { can, requirePermission, setFlash } = require('./auth');
const { ValidationError, ForbiddenError, NotFoundError } = require('./errors');
const { renderCobroDetalle } = require('./cobro-view');

const PERMISO = 'pagos.revisar';

const idParam = (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new NotFoundError();
  return id;
};

const dirDe = (req) => comprobantes.dirComprobantes(req.app.locals.config);

// ---------- Recepción del archivo (multipart) ----------
// Memoria, un solo archivo, máximo 5 MB. El tipo real se comprueba en el servicio, no aquí.
const recibirArchivo = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: comprobantes.MAX_BYTES, files: 1, fields: 4, fieldSize: 2048, parts: 6, fieldNestingDepth: 0, fieldArrayIndexLimit: 0 },
  defParamCharset: 'utf8',
  // El nombre original solo se guarda como texto para mostrar (escapado); la ruta en disco es aleatoria.
  preservePath: true,
}).single('archivo');

function mensajeDeSubida(err) {
  if (err && err.code === 'LIMIT_FILE_SIZE') return 'El archivo supera el máximo de 5 MB.';
  if (err && (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE')) return 'Envíe un solo archivo.';
  return 'No se pudo leer el archivo enviado. Intente de nuevo.';
}

// Va en app.js ANTES de csrf(): el formulario es multipart y el token CSRF viaja en el cuerpo,
// que solo existe una vez que multer lo ha leído. Antes de leer nada se exige sesión y permiso
// (sin sesión redirige al login; sin permiso, acceso denegado), de modo que un visitante anónimo
// no hace trabajar al servidor. Multer trabaja en memoria: el archivo se escribe a disco solo después de
// que csrf() pasa (y de las validaciones del servicio). La verificación del token es la de csrf() de siempre.
function subidaAntesDeCsrf() {
  return [
    (req, res, next) => {
      if (!res.locals.user) return res.redirect('/login');
      if (!can(res.locals.user, PERMISO)) {
        // Esta ruta se ejecuta antes de csrf(): la vista de error necesita estos valores.
        res.locals.csrfToken = (req.session && req.session.csrf) || '';
        res.locals.flash = null;
        return next(new ForbiddenError());
      }
      return next();
    },
    (req, res, next) => {
      recibirArchivo(req, res, (err) => {
        // Si falla la lectura (por ejemplo, archivo de más de 5 MB) no se corta aquí: se anota el motivo y
        // csrf() decide primero si el token es válido; recién después la ruta muestra el mensaje.
        if (err) req.errorSubida = mensajeDeSubida(err);
        next();
      });
    },
  ];
}

// Rutas internas: se montan después del login.
function comprobantesRouter() {
  const r = express.Router();
  const puede = requirePermission(PERMISO);

  // Contador de pendientes para el menú.
  r.use((req, res, next) => {
    res.locals.comprobantesPendientes = can(res.locals.user, PERMISO) ? comprobantes.contarPendientes(req.app.locals.db) : 0;
    next();
  });

  r.get('/comprobantes', puede, (req, res) => {
    res.render('comprobantes', { title: 'Comprobantes por revisar', pendientes: comprobantes.listarPendientes(req.app.locals.db) });
  });

  // Subida: los errores de validación (tipo, tamaño, sin archivo) se muestran en la página del cobro con 422;
  // los demás errores de negocio (cobro no pendiente, no existe) salen como página de error con su código (409, 404).
  r.post('/cobros/:id/comprobantes', puede, async (req, res) => {
    const cobroId = idParam(req);
    try {
      if (req.errorSubida) throw new ValidationError({ archivo: req.errorSubida });
      const { id, repetidos } = comprobantes.subirComprobante(req.app.locals.db, {
        cobroId, archivo: req.file, user: res.locals.user, origen: 'secretaria', dir: dirDe(req),
      });
      setFlash(req, 'ok', repetidos.length
        ? 'Comprobante subido. Atención: este mismo archivo ya se había subido antes; revíselo con cuidado.'
        : 'Comprobante subido. Queda pendiente de revisión.');
      return res.redirect(`/comprobantes/${id}`);
    } catch (err) {
      if (err instanceof ValidationError) return renderCobroDetalle(req, res, cobroId, { status: 422, errors: err.errors });
      throw err;
    }
  });

  function verDetalle(req, res, id, { status = 200, errors = {}, v = {} } = {}) {
    const datos = comprobantes.getComprobante(req.app.locals.db, id);
    res.status(status).render('comprobante_detalle', {
      title: `Comprobante ${datos.comprobante.id}`,
      ...datos,
      revisable: datos.comprobante.estado === 'pendiente' && datos.cobro.estado === 'pendiente',
      errors,
      v,
    });
  }

  r.get('/comprobantes/:id', puede, (req, res) => {
    verDetalle(req, res, idParam(req));
  });

  r.post('/comprobantes/:id/aprobar', puede, (req, res) => {
    const id = idParam(req);
    try {
      const { cobroId } = comprobantes.aprobarComprobante(req.app.locals.db, id, req.body, res.locals.user);
      setFlash(req, 'ok', 'Comprobante aprobado. El cobro quedó pagado.');
      return res.redirect(`/cobros/${cobroId}`);
    } catch (err) {
      if (err instanceof ValidationError) return verDetalle(req, res, id, { status: 422, errors: err.errors, v: req.body });
      throw err;
    }
  });

  r.post('/comprobantes/:id/rechazar', puede, (req, res) => {
    const id = idParam(req);
    try {
      comprobantes.rechazarComprobante(req.app.locals.db, id, req.body.motivo, res.locals.user);
      setFlash(req, 'ok', 'Comprobante rechazado. El cobro sigue pendiente.');
      return res.redirect('/comprobantes');
    } catch (err) {
      if (err instanceof ValidationError) return verDetalle(req, res, id, { status: 422, errors: err.errors, v: req.body });
      throw err;
    }
  });

  // El archivo nunca está en public/: solo sale por aquí, con sesión y permiso, y deja rastro en auditoría.
  r.get('/comprobantes/:id/archivo', puede, (req, res) => {
    const descargar = req.query.descargar === '1';
    const f = comprobantes.entregarArchivo(req.app.locals.db, idParam(req), res.locals.user, { dir: dirDe(req), descargar });
    res.set({
      'Content-Type': f.mime,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      // El nombre del archivo que se ofrece es siempre nuestro, nunca el que subió la persona.
      'Content-Disposition': `${descargar ? 'attachment' : 'inline'}; filename="${f.nombreDescarga}"`,
    });
    // Una imagen no necesita ejecutar ni cargar nada: se aísla por completo.
    if (f.mime !== 'application/pdf') res.set('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(fs.readFileSync(f.ruta));
  });

  return r;
}

module.exports = { comprobantesRouter, subidaAntesDeCsrf };
