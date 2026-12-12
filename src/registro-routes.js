'use strict';

const express = require('express');
const QRCode = require('qrcode');
const registro = require('./services/registro');
const { getCategories } = require('./services/settings');
const { requirePermission, setFlash } = require('./auth');
const { ValidationError, AppError } = require('./errors');
const { ageOn, todayISO } = require('./categories');

// Límite por IP para el formulario público: 5 envíos cada 15 minutos.
const envios = new Map();
const VENTANA_MS = 15 * 60 * 1000;
const MAX_ENVIOS = 5;
function excedeLimite(ip) {
  const ahora = Date.now();
  const recientes = (envios.get(ip) || []).filter((t) => ahora - t < VENTANA_MS);
  const bloqueado = recientes.length >= MAX_ENVIOS;
  if (!bloqueado) recientes.push(ahora);
  envios.set(ip, recientes);
  return bloqueado;
}

function baseUrl(req) {
  return req.app.locals.config.publicUrl || `${req.protocol}://${req.get('host')}`;
}

// Rutas públicas: sin sesión. Van antes de la protección de login.
function publicRouter() {
  const r = express.Router();

  r.get('/registro/gracias', (req, res) => {
    res.render('registro_gracias', { title: 'Solicitud recibida', user: null });
  });

  r.get('/registro/:token', (req, res) => {
    const enlace = registro.enlaceVigente(req.app.locals.db, req.params.token);
    if (!enlace) return res.status(410).render('registro_publico', { title: 'Registro', user: null, enlace: null, errors: {}, v: {}, t: {} });
    return res.render('registro_publico', { title: 'Inscripción', user: null, enlace, errors: {}, v: {}, t: {} });
  });

  r.post('/registro/:token', (req, res) => {
    const db = req.app.locals.db;
    const token = req.params.token;
    // Campo trampa oculto: los bots lo llenan. Se responde como éxito sin guardar nada.
    if (req.body.website) return res.redirect('/registro/gracias');
    if (excedeLimite(req.ip)) {
      return res.status(429).render('registro_publico', {
        title: 'Inscripción', user: null, enlace: registro.enlaceVigente(db, token), errors: {},
        v: req.body, t: {}, aviso: 'Recibimos demasiados intentos desde esta conexión. Intente de nuevo en unos minutos.',
      });
    }
    const tutor = {
      t_nombre: req.body.t_nombre, t_documento: req.body.t_documento, t_celular: req.body.t_celular,
      t_correo: req.body.t_correo, t_parentesco: req.body.t_parentesco,
    };
    try {
      registro.enviarSolicitud(db, token, req.body);
      return res.redirect('/registro/gracias');
    } catch (err) {
      if (err instanceof ValidationError) {
        return res.status(422).render('registro_publico', {
          title: 'Inscripción', user: null, enlace: registro.enlaceVigente(db, token), errors: err.errors, v: req.body, t: tutor,
        });
      }
      if (err instanceof AppError) {
        return res.status(err.status).render('registro_publico', { title: 'Inscripción', user: null, enlace: null, errors: {}, v: {}, t: {} });
      }
      throw err;
    }
  });

  return r;
}

// Rutas internas: se montan después del login.
function staffRouter() {
  const r = express.Router();
  const puedeEditar = requirePermission('estudiantes.editar');

  r.get('/enlaces', puedeEditar, (req, res) => {
    res.render('enlaces', { title: 'Enlaces de inscripción', enlaces: registro.listarEnlaces(req.app.locals.db), dias: 30 });
  });

  r.post('/enlaces', puedeEditar, (req, res) => {
    const db = req.app.locals.db;
    try {
      const id = registro.crearEnlace(db, req.body, res.locals.user);
      setFlash(req, 'ok', 'Enlace creado. Abra su código QR para imprimirlo.');
      return res.redirect(`/enlaces/${id}/qr`);
    } catch (err) {
      if (err instanceof ValidationError) {
        setFlash(req, 'error', Object.values(err.errors).join(' '));
        return res.redirect('/enlaces');
      }
      throw err;
    }
  });

  r.get('/enlaces/:id/qr', puedeEditar, async (req, res) => {
    const db = req.app.locals.db;
    const enlace = registro.getEnlace(db, Number(req.params.id));
    const url = `${baseUrl(req)}/registro/${enlace.token}`;
    const qrSvg = await QRCode.toString(url, { type: 'svg', margin: 1, width: 280 });
    res.render('enlace_qr', { title: 'Código QR de inscripción', enlace, url, qrSvg });
  });

  r.post('/enlaces/:id/desactivar', puedeEditar, (req, res) => {
    registro.desactivarEnlace(req.app.locals.db, Number(req.params.id), res.locals.user);
    setFlash(req, 'ok', 'Enlace desactivado. Los formularios ya enviados siguen pendientes de revisión.');
    res.redirect('/enlaces');
  });

  r.get('/solicitudes', puedeEditar, (req, res) => {
    const estado = ['pendiente', 'aprobada', 'rechazada'].includes(req.query.estado) ? req.query.estado : 'pendiente';
    const hoy = todayISO();
    const solicitudes = registro.listarSolicitudes(req.app.locals.db, estado)
      .map((s) => ({ ...s, edad: ageOn(s.fecha_nacimiento, hoy) }));
    res.render('solicitudes', { title: 'Solicitudes de inscripción', estado, solicitudes });
  });

  r.get('/solicitudes/:id', puedeEditar, (req, res) => {
    const db = req.app.locals.db;
    const solicitud = registro.getSolicitud(db, Number(req.params.id));
    res.render('solicitud_detalle', {
      title: 'Solicitud de inscripción', s: solicitud, edad: ageOn(solicitud.fecha_nacimiento, todayISO()),
      categorias: getCategories(db), canOverride: res.locals.can('estudiantes.categoria'), errors: {},
    });
  });

  r.post('/solicitudes/:id/aprobar', puedeEditar, (req, res) => {
    const db = req.app.locals.db;
    const id = Number(req.params.id);
    try {
      const estudianteId = registro.aprobarSolicitud(db, id, res.locals.user, {
        categoria_codigo: req.body.categoria_codigo || '',
        canOverride: res.locals.can('estudiantes.categoria'),
      });
      setFlash(req, 'ok', 'Solicitud aprobada. El estudiante ya está registrado.');
      return res.redirect(`/estudiantes/${estudianteId}`);
    } catch (err) {
      if (err instanceof ValidationError || err instanceof AppError) {
        setFlash(req, 'error', err instanceof ValidationError ? Object.values(err.errors).join(' ') : err.message);
        return res.redirect(`/solicitudes/${id}`);
      }
      throw err;
    }
  });

  r.post('/solicitudes/:id/rechazar', puedeEditar, (req, res) => {
    const id = Number(req.params.id);
    try {
      registro.rechazarSolicitud(req.app.locals.db, id, req.body.motivo, res.locals.user);
      setFlash(req, 'ok', 'Solicitud rechazada.');
    } catch (err) {
      if (err instanceof ValidationError || err instanceof AppError) {
        setFlash(req, 'error', err instanceof ValidationError ? Object.values(err.errors).join(' ') : err.message);
        return res.redirect(`/solicitudes/${id}`);
      }
      throw err;
    }
    return res.redirect('/solicitudes?estado=rechazada');
  });

  return r;
}

module.exports = { publicRouter, staffRouter };
