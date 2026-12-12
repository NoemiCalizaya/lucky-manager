'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const session = require('express-session');
const config = require('./config');
const { openDatabase } = require('./db');
const { loadUser, csrf } = require('./auth');
const { buildRouter } = require('./routes');
const { publicRouter } = require('./registro-routes');
const payments = require('./services/payments');
const { AppError } = require('./errors');

function secretoValido(recibido, esperado) {
  const a = Buffer.from(String(recibido || ''));
  const b = Buffer.from(esperado);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function createApp({ db, config: cfg = config } = {}) {
  const database = db || openDatabase(cfg.dbPath);
  const app = express();

  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));
  app.disable('x-powered-by');
  app.locals.db = database;
  app.locals.config = cfg;

  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(express.json({ limit: '100kb' }));
  app.use('/static', express.static(path.join(__dirname, '..', 'public')));
  app.use(session({
    secret: cfg.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: cfg.secureCookies, maxAge: 8 * 60 * 60 * 1000 },
  }));

  // Aviso de pago del banco: lo llama el banco, no un navegador, así que va sin CSRF pero con secreto.
  app.post('/api/pagos/notificacion', (req, res) => {
    if (!cfg.webhookSecret) return res.status(503).json({ error: 'Webhook no configurado.' });
    if (!secretoValido(req.get('x-webhook-secret'), cfg.webhookSecret)) return res.status(401).json({ error: 'No autorizado.' });
    const resultado = payments.procesarNotificacionBanco(database, req.body || {});
    return res.status(200).json(resultado);
  });

  app.use(loadUser(database));
  app.use(csrf());
  app.use(publicRouter());
  app.use(buildRouter());

  app.use((req, res) => {
    res.status(404).render('error', { title: 'No encontrado', status: 404, message: 'La página no existe.' });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'JSON no válido.' });
    }
    const status = err instanceof AppError ? err.status : 500;
    if (status >= 500) console.error(err);
    const message = status >= 500 ? 'Ocurrió un error interno. Revise el registro del servidor.' : err.message;
    if (req.path.startsWith('/api/')) return res.status(status).json({ error: message });
    return res.status(status).render('error', { title: 'Error', status, message });
  });

  return app;
}

module.exports = { createApp };
