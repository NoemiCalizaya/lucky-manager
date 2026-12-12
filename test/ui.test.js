'use strict';

// Pruebas del rediseño visual (menú, listado, ficha, campos). Comprueban lo que la pantalla
// deja hacer y ver según el rol, no el maquetado. Base temporal y datos inventados.

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../src/db');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/auth');
const students = require('../src/services/students');
const billing = require('../src/services/billing');
const { currentPeriod } = require('../src/categories');

const PASS = 'clave-ficticia-ui-1';
const ADMIN = { id: 1, username: 'admin', rol: 'admin' };
const CONFIG = {
  sessionSecret: 'test-secret',
  secureCookies: false,
  webhookSecret: 'webhook-test-secret',
  qrProvider: 'mock',
  bisa: { apiUrl: '', apiKey: '' },
  loginMaxAttempts: 5,
  loginLockMinutes: 15,
};
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function birthForAge(age) {
  const t = new Date();
  return `${t.getFullYear() - age}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

// Cliente mínimo con cookies y token CSRF (mismo estilo que test/http.test.js).
function client(base) {
  let cookie = '';
  const req = async (method, path, { form } = {}) => {
    const headers = { cookie };
    let body;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(form).toString();
    }
    const res = await fetch(base + path, { method, headers, body, redirect: 'manual' });
    const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (setCookie.length) cookie = setCookie[0].split(';')[0];
    const text = await res.text();
    return { status: res.status, location: res.headers.get('location'), text };
  };
  const csrf = (html) => {
    const m = html.match(/name="_csrf" value="([^"]+)"/);
    return m ? m[1] : null;
  };
  return { req, csrf };
}

async function sesionDe(base, username) {
  const c = client(base);
  const token = c.csrf((await c.req('GET', '/login')).text);
  const r = await c.req('POST', '/login', { form: { username, password: PASS, _csrf: token } });
  assert.equal(r.status, 302, `inicia sesión ${username}`);
  return c;
}

// Base temporal con un admin, una secretaria y un docente. `sesion(usuario)` devuelve un cliente con sesión.
async function iniciar() {
  const db = openDatabase(':memory:');
  for (const [username, rol] of [['admin', 'admin'], ['secre', 'secretaria'], ['docente', 'docente']]) {
    db.prepare('INSERT INTO usuarios (username, nombre, password_hash, rol, created_at) VALUES (?,?,?,?,?)')
      .run(username, `Usuario ${rol} ficticio`, hashPassword(PASS), rol, '2026-01-01');
  }
  const server = createApp({ db, config: CONFIG }).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  return { db, server, base, sesion: (u) => sesionDe(base, u) };
}

// Alta de estudiante con datos inventados. Devuelve el id.
function alumno(db, datos = {}, tutor = {}) {
  const input = {
    nombres: 'Alumno Ficticio', fecha_nacimiento: birthForAge(9),
    contacto_emergencia_nombre: 'Contacto Ficticio', contacto_emergencia_celular: '70000001',
    consentimiento: 'on', ...datos,
  };
  const tutorInput = { nombre: 'Tutora Ficticia Uno', celular: '71000001', parentesco: 'madre', ...tutor };
  return students.createStudent(db, input, tutorInput, ADMIN);
}

// 27 alumnas/os de ODI 2 activos (para tener dos páginas), uno de ODI 1 y uno retirado.
function sembrarListado(db) {
  for (let i = 1; i <= 27; i += 1) {
    const n = String(i).padStart(2, '0');
    alumno(db, { nombres: `Alumno Ficticio ${n}` }, { nombre: `Tutora Ficticia ${n}`, celular: `710${String(i).padStart(5, '0')}` });
  }
  alumno(db, { nombres: 'Alumno Chico Ficticio', fecha_nacimiento: birthForAge(5) });
  alumno(db, { nombres: 'Alumno Retirado Ficticio', estado: 'retirado' });
}

// Bloque HTML desde el inicio indicado hasta el </form> que lo cierra.
function bloqueForm(html, inicio) {
  const i = html.indexOf(inicio);
  assert.ok(i >= 0, `hay un formulario que empieza con ${inicio}`);
  return html.slice(i, html.indexOf('</form>', i) + '</form>'.length);
}

// Bloque <label> del campo `name` (incluye su mensaje de error, si lo tiene).
function campo(html, name) {
  const i = html.indexOf(`name="${name}"`);
  assert.ok(i >= 0, `hay un campo ${name}`);
  return html.slice(html.lastIndexOf('<label', i), html.indexOf('</label>', i) + '</label>'.length);
}

// URL de un enlace del listado (el HTML escapa & como &amp;).
function enlace(html, patron) {
  const m = html.match(patron);
  assert.ok(m, `hay un enlace que cumple ${patron}`);
  return new URL(m[1].replace(/&amp;/g, '&'), 'http://local.test');
}

function vinculos(db, estudianteId) {
  return db.prepare(`
    SELECT t.id, t.nombre, et.responsable_pago FROM estudiante_tutor et JOIN tutores t ON t.id = et.tutor_id
    WHERE et.estudiante_id = ? ORDER BY t.id
  `).all(estudianteId);
}

test('menú: cada rol ve sus secciones y «Salir» es un POST con _csrf', async () => {
  const s = await iniciar();
  try {
    const todas = ['/tutores', '/solicitudes', '/enlaces', '/cobros', '/comprobantes', '/pagos/revision', '/reportes', '/configuracion', '/auditoria'];
    // Clave: usuario de prueba (ver iniciar()). Valor: secciones que debe ver ese rol.
    const esperado = {
      admin: todas,
      secre: todas.filter((h) => h !== '/configuracion' && h !== '/auditoria'),
      docente: [],
    };
    for (const [usuario, secciones] of Object.entries(esperado)) {
      const c = await s.sesion(usuario);
      const r = await c.req('GET', '/estudiantes');
      assert.equal(r.status, 200);
      assert.ok(r.text.includes('href="/estudiantes"'), `${usuario} ve Estudiantes`);
      for (const href of secciones) assert.ok(r.text.includes(`href="${href}"`), `${usuario} ve ${href}`);
      for (const href of todas.filter((h) => !secciones.includes(h))) {
        assert.ok(!r.text.includes(`href="${href}"`), `${usuario} no ve ${href}`);
      }
      assert.match(r.text, /<form method="post" action="\/logout" class="inline">\s*<input type="hidden" name="_csrf" value="[^"]+">\s*<button class="link" type="submit">Salir<\/button>/, `${usuario}: «Salir» es un POST con _csrf`);
    }
  } finally {
    s.server.close();
  }
});

test('«Salir» sin _csrf se rechaza y con _csrf cierra la sesión', async () => {
  const s = await iniciar();
  try {
    const c = await s.sesion('secre');
    let r = await c.req('GET', '/estudiantes');
    const token = c.csrf(r.text);

    r = await c.req('POST', '/logout', { form: {} });
    assert.equal(r.status, 403);
    r = await c.req('GET', '/estudiantes');
    assert.equal(r.status, 200, 'sigue con sesión tras el intento sin token');

    r = await c.req('POST', '/logout', { form: { _csrf: token } });
    assert.equal(r.status, 302);
    assert.equal(r.location, '/login');
    r = await c.req('GET', '/estudiantes');
    assert.equal(r.location, '/login');
  } finally {
    s.server.close();
  }
});

test('listado: conserva filtros en el formulario, pestañas, paginación y exportación', async () => {
  const s = await iniciar();
  try {
    sembrarListado(s.db);
    const c = await s.sesion('admin');
    const r = await c.req('GET', '/estudiantes?categoria=ODI%202&q=Alumno&estado=activo');
    assert.equal(r.status, 200);
    assert.match(r.text, /<input type="hidden" name="categoria" value="ODI 2">/);
    assert.match(r.text, /<input type="search" name="q" value="Alumno"/);
    assert.match(r.text, /<option value="activo" selected>Solo activos<\/option>/);
    assert.match(r.text, /Estudiantes <span class="muted">\(27\)<\/span>/);
    assert.match(r.text, /Página 1 de 2/);

    // Pestañas: «Todos» conserva q y estado; la categoría activa conserva q y estado.
    const todos = enlace(r.text, /href="([^"]*)">Todos</);
    assert.equal(todos.searchParams.get('q'), 'Alumno');
    assert.equal(todos.searchParams.get('estado'), 'activo');
    assert.equal(todos.searchParams.get('categoria'), null);
    const activa = enlace(r.text, /<a class="activa" aria-current="page" href="([^"]*)">ODI 2 </);
    assert.equal(activa.searchParams.get('categoria'), 'ODI 2');
    assert.equal(activa.searchParams.get('q'), 'Alumno');

    // Paginación: «Siguiente» y, en la página 2, «Anterior», con todos los filtros.
    const siguiente = enlace(r.text, /href="([^"]*)">Siguiente/);
    assert.equal(siguiente.searchParams.get('page'), '2');
    assert.equal(siguiente.searchParams.get('categoria'), 'ODI 2');
    assert.equal(siguiente.searchParams.get('q'), 'Alumno');
    assert.equal(siguiente.searchParams.get('estado'), 'activo');
    const p2 = await c.req('GET', siguiente.pathname + siguiente.search);
    assert.match(p2.text, /Del 26 al 27 de 27/);
    const anterior = enlace(p2.text, /href="([^"]*)">← Anterior/);
    assert.equal(anterior.searchParams.get('page'), '1');
    assert.equal(anterior.searchParams.get('categoria'), 'ODI 2');
    assert.equal(anterior.searchParams.get('q'), 'Alumno');

    // Exportación: el CSV respeta los filtros (27 filas más cabecera; sin ODI 1 ni retirados).
    const exp = enlace(r.text, /href="(\/estudiantes\/exportar\.csv[^"]*)"/);
    assert.equal(exp.searchParams.get('categoria'), 'ODI 2');
    assert.equal(exp.searchParams.get('q'), 'Alumno');
    assert.equal(exp.searchParams.get('estado'), 'activo');
    const csv = await c.req('GET', exp.pathname + exp.search);
    assert.equal(csv.status, 200);
    assert.equal(csv.text.split('\r\n').length, 28);
    assert.ok(!csv.text.includes('Alumno Chico Ficticio'));
    assert.ok(!csv.text.includes('Alumno Retirado Ficticio'));

    // Botones según permiso.
    assert.ok(r.text.includes('Exportar a Excel'));
    assert.ok(r.text.includes('href="/estudiantes/nuevo"'));
  } finally {
    s.server.close();
  }
});

test('listado: «Exportar a Excel» y «Nuevo estudiante» solo aparecen con permiso', async () => {
  const s = await iniciar();
  try {
    sembrarListado(s.db);
    const sec = await (await s.sesion('secre')).req('GET', '/estudiantes');
    assert.ok(sec.text.includes('Exportar a Excel'));
    assert.ok(sec.text.includes('href="/estudiantes/nuevo"'));

    const doc = await s.sesion('docente');
    const r = await doc.req('GET', '/estudiantes');
    assert.equal(r.status, 200);
    assert.ok(!r.text.includes('Exportar a Excel'), 'el docente no exporta');
    assert.ok(!r.text.includes('Nuevo estudiante'), 'el docente no da de alta');
    assert.equal((await doc.req('GET', '/estudiantes/nuevo')).status, 403);
    assert.equal((await doc.req('GET', '/estudiantes/exportar.csv')).status, 403);
  } finally {
    s.server.close();
  }
});

test('listado: el docente no ve nombre ni celular de tutores (criterio de la spec)', {
  todo: 'Fallo anterior al rediseño: cambiar quién ve el tutor espera la decisión de la dueña (spec ui-nueva, pregunta 4).',
}, async () => {
  // El listado muestra «Tutor principal» y «Celular» a todos los roles, también al docente.
  const s = await iniciar();
  try {
    alumno(s.db, { nombres: 'Alumno Ficticio Tutelado' }, { nombre: 'Tutora Ficticia Tutelada', celular: '71999999' });
    const doc = await s.sesion('docente');
    const r = await doc.req('GET', '/estudiantes?q=Tutelado');
    assert.equal(r.status, 200);
    assert.ok(r.text.includes('Alumno Ficticio Tutelado'), 'el docente ve el listado');
    assert.ok(!r.text.includes('Tutora Ficticia Tutelada'), 'el docente no ve el tutor');
    assert.ok(!r.text.includes('71999999'), 'el docente no ve el celular del tutor');
  } finally {
    s.server.close();
  }
});

test('listado: con filtros sin resultados aparece «Limpiar filtros»', async () => {
  const s = await iniciar();
  try {
    sembrarListado(s.db);
    const c = await s.sesion('admin');
    const r = await c.req('GET', '/estudiantes?q=zzz-sin-resultado');
    assert.match(r.text, /No hay estudiantes con estos filtros\./);
    assert.ok(r.text.includes('href="/estudiantes">Limpiar filtros</a>'));
    const porCategoria = await c.req('GET', '/estudiantes?categoria=ODI%203');
    assert.ok(porCategoria.text.includes('Limpiar filtros'));
  } finally {
    s.server.close();
  }
});

test('listado: sin filtros y sin estudiantes no aparece «Limpiar filtros»', async () => {
  const s = await iniciar();
  try {
    const c = await s.sesion('admin');
    const r = await c.req('GET', '/estudiantes');
    assert.equal(r.status, 200);
    assert.ok(!r.text.includes('Limpiar filtros'));
  } finally {
    s.server.close();
  }
});

test('listado: las pestañas y la exportación no añaden page=undefined a la URL', async () => {
  // qs() en views/estudiantes.ejs recibe { page: undefined }: no debe llegar a la URL como texto.
  const s = await iniciar();
  try {
    sembrarListado(s.db);
    const c = await s.sesion('admin');
    const r = await c.req('GET', '/estudiantes?categoria=ODI%202&q=Alumno');
    assert.doesNotMatch(r.text, /page=undefined/);
  } finally {
    s.server.close();
  }
});

test('ficha: el docente no ve tutores, contacto de emergencia, alergias ni formularios de tutor', async () => {
  const s = await iniciar();
  try {
    const id = alumno(s.db, {
      nombres: 'Ficha Ficticia Uno', alergias_medicas: 'Alergia ficticia al mani',
    }, { correo: 'tutora1@ejemplo.test' });
    const doc = await s.sesion('docente');
    const r = await doc.req('GET', `/estudiantes/${id}`);
    assert.equal(r.status, 200);
    assert.ok(r.text.includes('Ficha Ficticia Uno'));
    assert.ok(r.text.includes('Historial de cobros'));
    assert.ok(!r.text.includes('Referencia'), 'el docente no ve la referencia de pago');
    for (const texto of [
      '<h2>Tutores</h2>', 'Tutora Ficticia Uno', 'tutora1@ejemplo.test', '71000001', 'Responsable de pago',
      'Contacto de emergencia', 'Contacto Ficticio', '70000001', '<h2>Datos médicos</h2>', 'Alergia ficticia al mani',
      'Agregar tutor', 'Quitar', 'Editar datos',
    ]) {
      assert.ok(!r.text.includes(texto), `el docente no ve «${texto}»`);
    }
    assert.ok(!r.text.includes(`/estudiantes/${id}/tutores`), 'el docente no tiene formularios de tutor');
  } finally {
    s.server.close();
  }
});

test('ficha: la secretaria y el admin ven tutores, contacto, alergias (dentro de «Mostrar datos») y formularios', async () => {
  const s = await iniciar();
  try {
    const id = alumno(s.db, {
      nombres: 'Ficha Ficticia Dos', alergias_medicas: 'Alergia ficticia al mani',
    }, { correo: 'tutora1@ejemplo.test' });
    for (const usuario of ['secre', 'admin']) {
      const c = await s.sesion(usuario);
      const r = await c.req('GET', `/estudiantes/${id}`);
      assert.equal(r.status, 200);
      assert.ok(r.text.includes('<h2>Tutores</h2>'), `${usuario} ve tutores`);
      assert.ok(r.text.includes('Tutora Ficticia Uno'));
      assert.ok(r.text.includes('tutora1@ejemplo.test'));
      assert.ok(r.text.includes('Contacto de emergencia'));
      assert.ok(r.text.includes('Contacto Ficticio'));
      assert.ok(r.text.includes('Agregar tutor'));
      assert.ok(r.text.includes('Editar datos'));
      assert.match(r.text, /<details class="revelar">[\s\S]*?Alergia ficticia al mani[\s\S]*?<\/details>/, `${usuario}: la alergia está dentro de «Mostrar datos»`);
      assert.match(r.text, /<summary class="btn"><span class="al-cerrar">Mostrar datos<\/span>/);
    }
  } finally {
    s.server.close();
  }
});

test('ficha: formularios de tutor con _csrf, action, nombres y confirmación; un solo responsable de pago', async () => {
  const s = await iniciar();
  try {
    const { db } = s;
    const id = alumno(db, { nombres: 'Tutores Ficticio Uno' });
    const sec = await s.sesion('secre');
    let r = await sec.req('GET', `/estudiantes/${id}`);
    const token = sec.csrf(r.text);

    const agregar = bloqueForm(r.text, `<form method="post" action="/estudiantes/${id}/tutores"`);
    assert.match(agregar, new RegExp(`<input type="hidden" name="_csrf" value="${token}">`));
    for (const nombre of ['tutor_id', 'parentesco', 'nombre', 'celular', 'correo', 'documento', 'responsable']) {
      assert.match(agregar, new RegExp(`name="${nombre}"`), `el formulario de agregar tiene ${nombre}`);
    }

    const quitar = bloqueForm(r.text, `<form method="post" action="/estudiantes/${id}/tutores/1/quitar"`);
    assert.match(quitar, new RegExp(`<input type="hidden" name="_csrf" value="${token}">`));
    assert.ok(quitar.includes(`onsubmit="return confirm('¿Quitar a este tutor del estudiante?')"`), 'quitar pide confirmación');

    // Agregar un tutor nuevo como responsable de pago: el anterior deja de serlo.
    r = await sec.req('POST', `/estudiantes/${id}/tutores`, { form: {
      _csrf: token, tutor_id: '', parentesco: 'tia', nombre: 'Tutora Ficticia Dos', celular: '72000002',
      correo: 'tutora2@ejemplo.test', documento: '', responsable: 'on',
    } });
    assert.equal(r.status, 302);
    assert.equal(r.location, `/estudiantes/${id}`);
    let v = vinculos(db, id);
    assert.deepEqual(v.map((x) => x.responsable_pago), [0, 1]);
    assert.equal(v[1].nombre, 'Tutora Ficticia Dos');
    r = await sec.req('GET', `/estudiantes/${id}`);
    assert.equal(r.text.split('Responsable de pago').length - 1, 1, 'solo un tutor aparece como responsable');

    // Sin _csrf no se agrega nada.
    r = await sec.req('POST', `/estudiantes/${id}/tutores`, { form: { tutor_id: '1', parentesco: 'padre' } });
    assert.equal(r.status, 403);
    assert.equal(vinculos(db, id).length, 2);

    // El docente no puede agregar tutores aunque tenga el formulario en mano.
    const doc = await s.sesion('docente');
    const tokenDoc = doc.csrf((await doc.req('GET', `/estudiantes/${id}`)).text);
    r = await doc.req('POST', `/estudiantes/${id}/tutores`, { form: { _csrf: tokenDoc, tutor_id: '1', parentesco: 'padre' } });
    assert.equal(r.status, 403);

    // Quitar con _csrf: el tutor no responsable sale y el último no se puede quitar.
    r = await sec.req('POST', `/estudiantes/${id}/tutores/1/quitar`, { form: { _csrf: token } });
    assert.equal(r.status, 302);
    v = vinculos(db, id);
    assert.deepEqual(v.map((x) => x.nombre), ['Tutora Ficticia Dos']);
    r = await sec.req('POST', `/estudiantes/${id}/tutores/2/quitar`, { form: { _csrf: token } });
    assert.equal(vinculos(db, id).length, 1, 'no se quita el último tutor');

    // Quitar sin _csrf se rechaza.
    const otro = alumno(db, { nombres: 'Tutores Ficticio Dos' }, { nombre: 'Tutora Ficticia Tres', celular: '73000003' });
    await sec.req('POST', `/estudiantes/${otro}/tutores`, { form: { _csrf: token, tutor_id: '', parentesco: 'tia', nombre: 'Tutora Ficticia Cuatro', celular: '74000004' } });
    r = await sec.req('POST', `/estudiantes/${otro}/tutores/${vinculos(db, otro)[1].id}/quitar`, { form: {} });
    assert.equal(r.status, 403);
    assert.equal(vinculos(db, otro).length, 2);
  } finally {
    s.server.close();
  }
});

test('ficha: cobro del mes con monto redondeado y «Ver cobro» solo con permiso', async () => {
  const s = await iniciar();
  try {
    const { db } = s;
    const periodo = currentPeriod();
    const [anio, mes] = periodo.split('-');
    // Base de ODI 2 = 250; con 15 % de descuento sale 212,5, que se redondea a 213.
    const conDescuento = alumno(db, { nombres: 'Cobro Ficticio Uno', descuento_pct: 15 });
    billing.generarCobros(db, periodo, ADMIN);
    const sinCobro = alumno(db, { nombres: 'Sin Cobro Ficticio' });
    const cobro = db.prepare('SELECT * FROM cobros WHERE estudiante_id = ? AND periodo = ?').get(conDescuento, periodo);
    const base = db.prepare('SELECT monto_base FROM categorias WHERE codigo = ?').get('ODI 2').monto_base;
    assert.equal(cobro.monto, Math.round((base * 85) / 100), 'el monto queda en Bs enteros');
    assert.equal(cobro.monto, 213);

    const adm = await s.sesion('admin');
    let r = await adm.req('GET', `/estudiantes/${conDescuento}`);
    assert.equal(r.status, 200);
    assert.ok(r.text.includes(`<span class="importe">Bs ${cobro.monto}</span>`));
    assert.doesNotMatch(r.text, /Bs \d+[.,]\d/, 'no se muestran decimales');
    assert.ok(r.text.includes(`Pago de ${MESES[Number(mes) - 1]}`));
    assert.ok(r.text.includes(`Vencimiento: 10/${mes}/${anio}`));
    assert.ok(r.text.includes(`href="/cobros/${cobro.id}">Ver cobro</a>`));

    r = await adm.req('GET', `/estudiantes/${sinCobro}`);
    assert.ok(r.text.includes('Sin cobro este mes.'));
    assert.ok(!r.text.includes('Ver cobro'));

    const sec = await s.sesion('secre');
    r = await sec.req('GET', `/estudiantes/${conDescuento}`);
    assert.ok(r.text.includes(`href="/cobros/${cobro.id}">Ver cobro</a>`), 'la secretaria tiene cobros.gestionar');

    const doc = await s.sesion('docente');
    r = await doc.req('GET', `/estudiantes/${conDescuento}`);
    assert.equal(r.status, 200);
    assert.ok(r.text.includes(`<span class="importe">Bs ${cobro.monto}</span>`));
    assert.ok(!r.text.includes('Ver cobro'), 'el docente no tiene el enlace a cobros');
  } finally {
    s.server.close();
  }
});

test('escapado: nombre, alergias y búsqueda salen escapados en listado y ficha', async () => {
  const s = await iniciar();
  try {
    const id = alumno(s.db, {
      nombres: 'Ana <b>Ficticia</b> & "Prueba"', alergias_medicas: '<u>Alergia</u>',
    });
    const c = await s.sesion('admin');

    const listado = await c.req('GET', '/estudiantes');
    assert.ok(!listado.text.includes('<b>Ficticia</b>'), 'el nombre no se interpreta como HTML');
    assert.ok(listado.text.includes('Ana &lt;b&gt;Ficticia&lt;/b&gt; &amp; &#34;Prueba&#34;'));

    const busqueda = await c.req('GET', '/estudiantes?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E');
    assert.equal(busqueda.status, 200);
    assert.ok(!busqueda.text.includes('<script>alert(1)</script>'), 'la búsqueda no se ejecuta');
    assert.ok(busqueda.text.includes('value="&lt;script&gt;alert(1)&lt;/script&gt;"'));

    const ficha = await c.req('GET', `/estudiantes/${id}`);
    assert.ok(!ficha.text.includes('<b>Ficticia</b>'));
    assert.ok(!ficha.text.includes('<u>Alergia</u>'));
    assert.ok(ficha.text.includes('Ana &lt;b&gt;Ficticia&lt;/b&gt; &amp; &#34;Prueba&#34;'));
    assert.ok(ficha.text.includes('&lt;u&gt;Alergia&lt;/u&gt;'));
  } finally {
    s.server.close();
  }
});

test('campos: un campo con error lleva aria-invalid y su mensaje; los demás conservan lo escrito', async () => {
  const s = await iniciar();
  try {
    const c = await s.sesion('admin');
    const token = c.csrf((await c.req('GET', '/estudiantes/nuevo')).text);
    const r = await c.req('POST', '/estudiantes', { form: {
      _csrf: token, nombres: 'Ab', fecha_nacimiento: birthForAge(9), colegio_curso: 'Colegio Ficticio 5',
      contacto_emergencia_nombre: '', contacto_emergencia_celular: '12',
      t_nombre: 'Tutora Ficticia Uno', t_celular: '71000001', t_parentesco: 'madre',
    } });
    assert.equal(r.status, 422);

    const nombres = campo(r.text, 'nombres');
    assert.ok(nombres.includes('con-error'));
    assert.match(nombres, /<input[^>]*name="nombres" value="Ab"[^>]*aria-invalid="true"/);
    assert.ok(nombres.includes('<small class="error">Escriba nombres y apellidos.</small>'));

    const contacto = campo(r.text, 'contacto_emergencia_celular');
    assert.ok(contacto.includes('con-error'));
    assert.match(contacto, /aria-invalid="true"/);
    assert.ok(contacto.includes('Celular no válido.'));

    const consentimiento = campo(r.text, 'consentimiento');
    assert.ok(consentimiento.includes('con-error'));
    assert.ok(consentimiento.includes('Se requiere la autorización del padre, madre o tutor.'));

    const colegio = campo(r.text, 'colegio_curso');
    assert.ok(!colegio.includes('con-error'));
    assert.ok(!colegio.includes('aria-invalid'));
    assert.ok(colegio.includes('value="Colegio Ficticio 5"'), 'el valor escrito se conserva');
  } finally {
    s.server.close();
  }
});

test('edades: 4 y 16 años entran en su categoría; 3 y 17 se rechazan con el mensaje del campo', async () => {
  const s = await iniciar();
  try {
    const c = await s.sesion('admin');
    const token = c.csrf((await c.req('GET', '/estudiantes/nuevo')).text);
    const datos = (edad) => ({
      _csrf: token, nombres: `Limite Ficticio ${edad}`, fecha_nacimiento: birthForAge(edad),
      contacto_emergencia_nombre: 'Contacto Ficticio', contacto_emergencia_celular: '70000003', consentimiento: 'on',
      t_nombre: 'Tutora Ficticia Limite', t_celular: '71000003', t_parentesco: 'madre',
    });

    for (const [edad, codigo] of [[4, 'ODI 1'], [16, 'ODI 3']]) {
      const r = await c.req('POST', '/estudiantes', { form: datos(edad) });
      assert.equal(r.status, 302, `la edad ${edad} se acepta`);
      const row = s.db.prepare('SELECT categoria_codigo FROM estudiantes WHERE id = ?').get(Number(r.location.split('/').pop()));
      assert.equal(row.categoria_codigo, codigo, `la edad ${edad} cae en ${codigo}`);
    }

    for (const edad of [3, 17]) {
      const r = await c.req('POST', '/estudiantes', { form: datos(edad) });
      assert.equal(r.status, 422, `la edad ${edad} se rechaza`);
      const fecha = campo(r.text, 'fecha_nacimiento');
      assert.ok(fecha.includes('con-error'));
      assert.match(fecha, /aria-invalid="true"/);
      assert.ok(fecha.includes(`La edad calculada (${edad} años) está fuera del rango de 4 a 16 años.`));
    }
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM estudiantes').get().n, 2, 'los rechazados no crean estudiante');
  } finally {
    s.server.close();
  }
});
