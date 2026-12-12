'use strict';

const crypto = require('node:crypto');
const config = require('./config');
const { audit } = require('./audit');
const { nowLocal } = require('./db');
const { ForbiddenError } = require('./errors');

// ---------- Contraseñas (scrypt, incluido en Node: sin dependencias extra) ----------

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  const [alg, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(actual, expected);
}

// ---------- Permisos por rol ----------
// admin: control total. secretaria: operación diaria. docente: solo consulta básica de estudiantes.

const PERMISSIONS = {
  admin: [
    'estudiantes.ver', 'estudiantes.editar', 'estudiantes.sensibles', 'estudiantes.categoria',
    'tutores.gestionar', 'cobros.gestionar', 'pagos.revisar', 'reportes.ver', 'exportar',
    'configuracion.editar', 'auditoria.ver',
  ],
  secretaria: [
    'estudiantes.ver', 'estudiantes.editar', 'estudiantes.sensibles',
    'tutores.gestionar', 'cobros.gestionar', 'pagos.revisar', 'reportes.ver', 'exportar',
  ],
  docente: ['estudiantes.ver'],
};

function can(user, permission) {
  return Boolean(user) && (PERMISSIONS[user.rol] || []).includes(permission);
}

function requirePermission(permission) {
  return (req, res, next) => {
    if (can(res.locals.user, permission)) return next();
    return next(new ForbiddenError());
  };
}

// ---------- Middlewares ----------

// Carga el usuario de la sesión (si está activo) y expone helpers a las vistas.
function loadUser(db) {
  return (req, res, next) => {
    res.locals.can = (perm) => can(res.locals.user, perm);
    res.locals.user = null;
    const userId = req.session && req.session.userId;
    if (userId) {
      const user = db.prepare('SELECT id, username, nombre, rol, activo FROM usuarios WHERE id = ?').get(userId);
      if (user && user.activo) {
        res.locals.user = user;
      } else {
        delete req.session.userId;
      }
    }
    next();
  };
}

function requireLogin(req, res, next) {
  if (res.locals.user) return next();
  return res.redirect('/login');
}

// Token CSRF por sesión: todo formulario POST debe enviarlo en el campo _csrf.
function csrf() {
  return (req, res, next) => {
    if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
    res.locals.csrfToken = req.session.csrf;

    // Mensajes de un solo uso: se leen en esta petición y se borran.
    res.locals.flash = req.session.flash || null;
    delete req.session.flash;

    if (req.method !== 'POST') return next();
    // Un _csrf que no sea texto (por ejemplo, una lista) se toma como inválido.
    const sent = Buffer.from(req.body && typeof req.body._csrf === 'string' ? req.body._csrf : '');
    const expected = Buffer.from(req.session.csrf);
    const ok = sent.length === expected.length && crypto.timingSafeEqual(sent, expected);
    if (!ok) return res.status(403).render('error', { title: 'Error', status: 403, message: 'La sesión del formulario expiró. Recargue la página e intente de nuevo.' });
    return next();
  };
}

function setFlash(req, type, msg) {
  req.session.flash = { type, msg };
}

// ---------- Inicio y cierre de sesión ----------

function loginHandlers(db) {
  return {
    showLogin(req, res) {
      if (res.locals.user) return res.redirect('/estudiantes');
      return res.render('login', { title: 'Ingresar', error: null, username: '' });
    },

    login(req, res) {
      const username = String(req.body.username || '').trim();
      const password = String(req.body.password || '');
      const fail = (msg) => res.status(401).render('login', { title: 'Ingresar', error: msg, username });

      const user = db.prepare('SELECT * FROM usuarios WHERE username = ?').get(username);
      // Mensaje genérico para no revelar si el usuario existe.
      if (!user || !user.activo) return fail('Usuario o contraseña incorrectos.');

      if (user.bloqueado_hasta && user.bloqueado_hasta > nowLocal()) {
        return fail('Cuenta bloqueada temporalmente por intentos fallidos. Intente más tarde.');
      }

      if (!verifyPassword(password, user.password_hash)) {
        const intentos = user.intentos_fallidos + 1;
        let bloqueo = null;
        if (intentos >= config.loginMaxAttempts) {
          bloqueo = nowLocal(new Date(Date.now() + config.loginLockMinutes * 60000));
        }
        db.prepare('UPDATE usuarios SET intentos_fallidos = ?, bloqueado_hasta = ? WHERE id = ?')
          .run(bloqueo ? 0 : intentos, bloqueo, user.id);
        return fail('Usuario o contraseña incorrectos.');
      }

      db.prepare('UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = ?').run(user.id);
      // Nueva sesión tras autenticarse (evita fijación de sesión).
      req.session.regenerate((err) => {
        if (err) return res.status(500).render('error', { title: 'Error', status: 500, message: 'No se pudo iniciar la sesión.' });
        req.session.userId = user.id;
        req.session.csrf = crypto.randomBytes(24).toString('hex');
        audit(db, user, 'ingreso', 'usuario', user.id);
        return res.redirect('/estudiantes');
      });
    },

    logout(req, res) {
      const user = res.locals.user;
      if (user) audit(db, user, 'salida', 'usuario', user.id);
      req.session.destroy(() => res.redirect('/login'));
    },
  };
}

module.exports = {
  hashPassword,
  verifyPassword,
  can,
  requirePermission,
  loadUser,
  requireLogin,
  csrf,
  setFlash,
  loginHandlers,
  PERMISSIONS,
};
