'use strict';

const express = require('express');
const { requirePermission, requireLogin, setFlash, loginHandlers } = require('./auth');
const { AppError, ValidationError, NotFoundError } = require('./errors');
const { currentPeriod, isValidPeriod, todayISO, ageOn } = require('./categories');
const { getCategories, getConfig, updateCategory, saveGeneral, recalculateCategories, modoPago } = require('./services/settings');
const tutores = require('./services/tutores');
const students = require('./services/students');
const billing = require('./services/billing');
const payments = require('./services/payments');
const { getQrProvider } = require('./providers/qr');
const { staffRouter } = require('./registro-routes');
const { comprobantesRouter } = require('./comprobantes-routes');
const { renderCobroDetalle } = require('./cobro-view');

// Errores de validación vuelven al formulario con los mensajes; otros errores de negocio, con un aviso.
function handleError(err, req, res, { back, render }) {
  if (err instanceof ValidationError) return render(err.errors);
  if (err instanceof AppError && err.status !== 404 && err.status < 500) {
    setFlash(req, 'error', err.message);
    return res.redirect(back);
  }
  throw err;
}

const idParam = (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new NotFoundError();
  return id;
};

const csvCell = (v) => {
  const s = v == null ? '' : String(v);
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function buildRouter() {
  const r = express.Router();

  // ---------- Sesión ----------
  r.get('/login', (req, res, next) => loginHandlers(req.app.locals.db).showLogin(req, res, next));
  r.post('/login', (req, res) => loginHandlers(req.app.locals.db).login(req, res));
  r.post('/logout', (req, res) => loginHandlers(req.app.locals.db).logout(req, res));

  r.use(requireLogin);
  r.get('/', (req, res) => res.redirect('/estudiantes'));
  r.use(staffRouter());
  r.use(comprobantesRouter());

  // ---------- Estudiantes ----------
  r.get('/estudiantes', requirePermission('estudiantes.ver'), (req, res) => {
    const db = req.app.locals.db;
    const periodo = currentPeriod();
    const filtros = {
      categoria: String(req.query.categoria || ''),
      q: String(req.query.q || '').trim(),
      estado: String(req.query.estado || ''),
    };
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const data = students.queryStudents(db, { ...filtros, periodo, page });
    res.render('estudiantes', {
      title: 'Estudiantes', ...data, filtros, periodo, categorias: getCategories(db),
      totalPaginas: Math.max(1, Math.ceil(data.total / data.pageSize)),
    });
  });

  r.get('/estudiantes/exportar.csv', requirePermission('exportar'), (req, res) => {
    const db = req.app.locals.db;
    const { rows } = students.queryStudents(db, {
      categoria: String(req.query.categoria || ''),
      q: String(req.query.q || '').trim(),
      estado: String(req.query.estado || ''),
      periodo: currentPeriod(),
      paginate: false,
    });
    // Sin alergias ni contacto de emergencia: la exportación sale del sistema.
    const cabecera = ['Nombres', 'Edad', 'Categoria', 'Estado', 'Tutor principal', 'Celular tutor', 'Pago del mes'];
    const lineas = rows.map((e) => [e.nombres, e.edad, e.categoria_codigo, e.estado, e.tutor_nombre, e.tutor_celular, e.pago_mes || 'sin cobro'].map(csvCell).join(';'));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="lucky-estudiantes-${todayISO()}.csv"`);
    res.send('﻿' + [cabecera.join(';'), ...lineas].join('\r\n'));
  });

  r.get('/estudiantes/nuevo', requirePermission('estudiantes.editar'), (req, res) => {
    const db = req.app.locals.db;
    res.render('estudiante_form', {
      title: 'Nuevo estudiante', isNew: true, action: '/estudiantes', v: {}, t: {}, errors: {},
      categorias: getCategories(db), canOverride: res.locals.can('estudiantes.categoria'),
    });
  });

  r.post('/estudiantes', requirePermission('estudiantes.editar'), (req, res) => {
    const db = req.app.locals.db;
    const tutorInput = {
      nombre: req.body.t_nombre, documento: req.body.t_documento, celular: req.body.t_celular,
      correo: req.body.t_correo, parentesco: req.body.t_parentesco,
    };
    try {
      const id = students.createStudent(db, req.body, tutorInput, res.locals.user, { canOverride: res.locals.can('estudiantes.categoria') });
      setFlash(req, 'ok', 'Estudiante registrado.');
      res.redirect(`/estudiantes/${id}`);
    } catch (err) {
      handleError(err, req, res, {
        back: '/estudiantes/nuevo',
        render: (errors) => res.status(422).render('estudiante_form', {
          title: 'Nuevo estudiante', isNew: true, action: '/estudiantes', v: req.body, t: tutorInput, errors,
          categorias: getCategories(db), canOverride: res.locals.can('estudiantes.categoria'),
        }),
      });
    }
  });

  r.get('/estudiantes/:id', requirePermission('estudiantes.ver'), (req, res) => {
    const db = req.app.locals.db;
    const detalle = students.getStudentDetail(db, idParam(req));
    res.render('estudiante_detalle', {
      title: detalle.student.nombres, ...detalle, periodo: currentPeriod(),
      edad: ageOn(detalle.student.fecha_nacimiento, todayISO()),
      todosTutores: tutores.listTutores(db),
    });
  });

  r.get('/estudiantes/:id/editar', requirePermission('estudiantes.editar'), (req, res) => {
    const db = req.app.locals.db;
    const { student } = students.getStudentDetail(db, idParam(req));
    res.render('estudiante_form', {
      title: 'Editar estudiante', isNew: false, action: `/estudiantes/${student.id}`,
      v: { ...student, categoria_sel: student.categoria_manual ? student.categoria_codigo : '' }, t: {}, errors: {},
      categorias: getCategories(db), canOverride: res.locals.can('estudiantes.categoria'),
    });
  });

  r.post('/estudiantes/:id', requirePermission('estudiantes.editar'), (req, res) => {
    const db = req.app.locals.db;
    const id = idParam(req);
    try {
      students.updateStudent(db, id, req.body, res.locals.user, { canOverride: res.locals.can('estudiantes.categoria') });
      setFlash(req, 'ok', 'Cambios guardados.');
      res.redirect(`/estudiantes/${id}`);
    } catch (err) {
      handleError(err, req, res, {
        back: `/estudiantes/${id}/editar`,
        render: (errors) => res.status(422).render('estudiante_form', {
          title: 'Editar estudiante', isNew: false, action: `/estudiantes/${id}`,
          v: { ...req.body, id }, t: {}, errors, categorias: getCategories(db),
          canOverride: res.locals.can('estudiantes.categoria'),
        }),
      });
    }
  });

  // Vincular un tutor existente o crear uno nuevo para este estudiante.
  r.post('/estudiantes/:id/tutores', requirePermission('tutores.gestionar'), (req, res) => {
    const db = req.app.locals.db;
    const id = idParam(req);
    students.getStudentDetail(db, id);
    try {
      let tutorId = Number(req.body.tutor_id);
      if (!tutorId) {
        const { values, errors } = tutores.validateTutor(req.body);
        if (Object.keys(errors).length) throw new ValidationError(errors);
        tutorId = tutores.insertTutor(db, values, res.locals.user);
      }
      tutores.linkTutor(db, id, tutorId, { parentesco: req.body.parentesco, responsable: req.body.responsable === 'on' }, res.locals.user);
      setFlash(req, 'ok', 'Tutor vinculado.');
    } catch (err) {
      handleError(err, req, res, { back: `/estudiantes/${id}`, render: (errors) => {
        setFlash(req, 'error', Object.values(errors).join(' '));
        res.redirect(`/estudiantes/${id}`);
      } });
      return;
    }
    res.redirect(`/estudiantes/${id}`);
  });

  r.post('/estudiantes/:id/tutores/:tutorId/quitar', requirePermission('tutores.gestionar'), (req, res) => {
    const id = idParam(req);
    try {
      tutores.unlinkTutor(req.app.locals.db, id, Number(req.params.tutorId), res.locals.user);
      setFlash(req, 'ok', 'Tutor quitado del estudiante.');
    } catch (err) {
      handleError(err, req, res, { back: `/estudiantes/${id}`, render: () => res.redirect(`/estudiantes/${id}`) });
      return;
    }
    res.redirect(`/estudiantes/${id}`);
  });

  // ---------- Tutores ----------
  r.get('/tutores', requirePermission('tutores.gestionar'), (req, res) => {
    const q = String(req.query.q || '').trim();
    res.render('tutores', { title: 'Tutores', q, tutores: tutores.listTutores(req.app.locals.db, q) });
  });

  r.get('/tutores/nuevo', requirePermission('tutores.gestionar'), (req, res) => {
    res.render('tutor_form', { title: 'Nuevo tutor', action: '/tutores', v: {}, errors: {} });
  });

  r.post('/tutores', requirePermission('tutores.gestionar'), (req, res) => {
    const { values, errors } = tutores.validateTutor(req.body);
    if (Object.keys(errors).length) {
      return res.status(422).render('tutor_form', { title: 'Nuevo tutor', action: '/tutores', v: req.body, errors });
    }
    tutores.insertTutor(req.app.locals.db, values, res.locals.user);
    setFlash(req, 'ok', 'Tutor registrado.');
    return res.redirect('/tutores');
  });

  r.get('/tutores/:id/editar', requirePermission('tutores.gestionar'), (req, res) => {
    const v = tutores.getTutor(req.app.locals.db, idParam(req));
    res.render('tutor_form', { title: 'Editar tutor', action: `/tutores/${v.id}`, v, errors: {} });
  });

  r.post('/tutores/:id', requirePermission('tutores.gestionar'), (req, res) => {
    const id = idParam(req);
    try {
      tutores.updateTutor(req.app.locals.db, id, req.body, res.locals.user);
      setFlash(req, 'ok', 'Tutor actualizado.');
      res.redirect('/tutores');
    } catch (err) {
      handleError(err, req, res, { back: `/tutores/${id}/editar`, render: (errors) => res.status(422).render('tutor_form', {
        title: 'Editar tutor', action: `/tutores/${id}`, v: { ...req.body, id }, errors,
      }) });
    }
  });

  // ---------- Cobros ----------
  r.get('/cobros', requirePermission('cobros.gestionar'), (req, res) => {
    const db = req.app.locals.db;
    const periodo = isValidPeriod(req.query.periodo) ? req.query.periodo : currentPeriod();
    const estado = ['pendiente', 'pagado', 'anulado'].includes(req.query.estado) ? req.query.estado : '';
    const cobros = billing.listCobros(db, periodo, estado);
    const resumen = billing.reporte(db, periodo).resumen;
    res.render('cobros', { title: 'Cobros', periodo, estado, cobros, resumen, diaVencimiento: getConfig(db, 'dia_vencimiento') });
  });

  r.post('/cobros/generar', requirePermission('cobros.gestionar'), (req, res) => {
    const periodo = String(req.body.periodo || '');
    try {
      const { creados, omitidos } = billing.generarCobros(req.app.locals.db, periodo, res.locals.user);
      setFlash(req, 'ok', `Cobros de ${periodo}: ${creados} creados, ${omitidos} ya existían.`);
    } catch (err) {
      handleError(err, req, res, { back: '/cobros', render: () => res.redirect('/cobros') });
      return;
    }
    res.redirect(`/cobros?periodo=${encodeURIComponent(periodo)}`);
  });

  r.get('/cobros/:id', requirePermission('cobros.gestionar'), async (req, res) => {
    await renderCobroDetalle(req, res, idParam(req));
  });

  r.post('/cobros/:id/qr', requirePermission('cobros.gestionar'), async (req, res) => {
    const id = idParam(req);
    // Con modo_pago = comprobantes el QR está desactivado (el código se conserva por si vuelve la integración con el banco).
    if (modoPago(req.app.locals.db) !== 'qr') {
      throw new AppError('El cobro con QR está desactivado: el modo de pago actual es con comprobantes. El administrador puede cambiarlo en Configuración.', 409);
    }
    try {
      await billing.generarQr(req.app.locals.db, id, getQrProvider(req.app.locals.config), res.locals.user);
      setFlash(req, 'ok', 'QR generado.');
    } catch (err) {
      // Errores del proveedor (por ejemplo, Bisa no configurado) se muestran al usuario.
      if (err instanceof AppError) {
        handleError(err, req, res, { back: `/cobros/${id}`, render: () => res.redirect(`/cobros/${id}`) });
        return;
      }
      setFlash(req, 'error', `No se pudo generar el QR: ${err.message}`);
    }
    res.redirect(`/cobros/${id}`);
  });

  r.post('/cobros/:id/efectivo', requirePermission('cobros.gestionar'), (req, res) => {
    const id = idParam(req);
    try {
      payments.registrarPagoManual(req.app.locals.db, id, res.locals.user);
      setFlash(req, 'ok', 'Pago registrado.');
    } catch (err) {
      handleError(err, req, res, { back: `/cobros/${id}`, render: () => res.redirect(`/cobros/${id}`) });
      return;
    }
    res.redirect(`/cobros/${id}`);
  });

  // ---------- Conciliación ----------
  r.get('/pagos/revision', requirePermission('pagos.revisar'), (req, res) => {
    res.render('revision_pagos', { title: 'Revisión de pagos', notificaciones: payments.listarNotificaciones(req.app.locals.db) });
  });

  // ---------- Reportes ----------
  r.get('/reportes', requirePermission('reportes.ver'), (req, res) => {
    const periodo = isValidPeriod(req.query.periodo) ? req.query.periodo : currentPeriod();
    const data = billing.reporte(req.app.locals.db, periodo, todayISO());
    res.render('reportes', { title: 'Reportes', periodo, ...data });
  });

  // ---------- Configuración (solo admin) ----------
  r.get('/configuracion', requirePermission('configuracion.editar'), (req, res) => {
    const db = req.app.locals.db;
    res.render('configuracion', {
      title: 'Configuración', categorias: getCategories(db), errors: {},
      general: {
        referencia_edad: getConfig(db, 'referencia_edad'), dia_vencimiento: getConfig(db, 'dia_vencimiento'),
        modo_pago: modoPago(db), datos_pago: getConfig(db, 'datos_pago'),
      },
    });
  });

  r.post('/configuracion/categorias/:codigo', requirePermission('configuracion.editar'), (req, res) => {
    try {
      updateCategory(req.app.locals.db, req.params.codigo, req.body, res.locals.user);
      setFlash(req, 'ok', `Categoría ${req.params.codigo} actualizada.`);
      res.redirect('/configuracion');
    } catch (err) {
      handleError(err, req, res, { back: '/configuracion', render: (errors) => {
        setFlash(req, 'error', Object.values(errors).join(' '));
        res.redirect('/configuracion');
      } });
    }
  });

  r.post('/configuracion/general', requirePermission('configuracion.editar'), (req, res) => {
    try {
      saveGeneral(req.app.locals.db, req.body, res.locals.user);
      setFlash(req, 'ok', 'Configuración guardada.');
    } catch (err) {
      handleError(err, req, res, { back: '/configuracion', render: (errors) => {
        setFlash(req, 'error', Object.values(errors).join(' '));
        res.redirect('/configuracion');
      } });
      return;
    }
    res.redirect('/configuracion');
  });

  r.post('/configuracion/recalcular', requirePermission('configuracion.editar'), (req, res) => {
    const { actualizados, fueraDeRango } = recalculateCategories(req.app.locals.db, res.locals.user);
    setFlash(req, 'ok', `Categorías recalculadas: ${actualizados} cambiaron. ${fueraDeRango} quedaron fuera de rango de edad.`);
    res.redirect('/configuracion');
  });

  // ---------- Auditoría (solo admin) ----------
  r.get('/auditoria', requirePermission('auditoria.ver'), (req, res) => {
    const registros = req.app.locals.db.prepare('SELECT * FROM auditoria ORDER BY id DESC LIMIT 300').all();
    res.render('auditoria', { title: 'Auditoría', registros });
  });

  return r;
}

module.exports = { buildRouter };
