'use strict';

// Seguridad de la subida por HTTP: CSRF, multipart, tamaño y permisos.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MB,
  newDb,
  conDir,
  archivosEn,
  archivoJpg,
  archivoPng,
  crearCobro,
  subir,
  estadoDe,
  contar,
  cliente,
  subida,
  montarApp,
  cerrar,
} = require('./ayudas-comprobantes');

test('subida por HTTP sin token CSRF válido se rechaza con 403 y no guarda nada', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    await sec.token(`/cobros/${cobro.id}`);
    const sinToken = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ buffer: archivoJpg() }) });
    assert.equal(sinToken.status, 403);
    const tokenFalso = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ csrf: 'falso', buffer: archivoJpg() }) });
    assert.equal(tokenFalso.status, 403);
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
    assert.deepEqual(archivosEn(dir), []);
  } finally {
    cerrar(server);
  }
}));

test('subida por HTTP con archivo mayor de 5 MB: 422 con mensaje en español, no 500', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/cobros/${cobro.id}`);
    const r = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ csrf: t, buffer: archivoJpg(5 * MB + 1), nombre: 'grande.jpg' }) });
    assert.equal(r.status, 422);
    assert.match(r.text, /supera el máximo de 5 MB/);
    assert.doesNotMatch(r.text, /Ocurrió un error interno/);
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
    assert.deepEqual(archivosEn(dir), []);
  } finally {
    cerrar(server);
  }
}));

test('subida por HTTP sin archivo: 422 con el mensaje en el campo archivo', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/cobros/${cobro.id}`);
    const r = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ csrf: t }) });
    assert.equal(r.status, 422);
    assert.match(r.text, /Seleccione un archivo/);
  } finally {
    cerrar(server);
  }
}));

test('_csrf anidado o no textual se rechaza con 403 (nunca 500)', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { id } = subir(db, cobro, dir);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/comprobantes/${id}`);
    const anidado = await sec.req('POST', `/comprobantes/${id}/rechazar`, { texto: `_csrf[a]=${t}&motivo=Prueba` });
    assert.equal(anidado.status, 403);
    const lista = await sec.req('POST', `/comprobantes/${id}/rechazar`, { texto: `_csrf[]=${t}&motivo=Prueba` });
    assert.equal(lista.status, 403);
    const multiAnidado = subida({ buffer: archivoJpg(), nombre: 'x.jpg' });
    multiAnidado.append('_csrf[a]', t);
    const mp = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: multiAnidado });
    assert.equal(mp.status, 403);
    assert.equal(estadoDe(db, id), 'pendiente');
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 1);
  } finally {
    cerrar(server);
  }
}));

test('multipart: sin _csrf (ni antes ni después del archivo) da 403 y no se guarda nada', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    await sec.token(`/cobros/${cobro.id}`);
    const r = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ buffer: archivoJpg() }) });
    assert.equal(r.status, 403);
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
    assert.deepEqual(archivosEn(dir), []);
  } finally {
    cerrar(server);
  }
}));

// El token se valida con todo el cuerpo ya leído: el orden entre archivo y _csrf no cambia el resultado.
test('multipart: con el archivo primero y el _csrf válido después, el comprobante se crea (302)', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/cobros/${cobro.id}`);
    const fd = new FormData();
    fd.append('archivo', new Blob([archivoJpg()], { type: 'image/jpeg' }), 'x.jpg');
    fd.append('_csrf', t);
    const r = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: fd });
    assert.equal(r.status, 302);
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 1);
    assert.equal(archivosEn(dir).length, 1);
  } finally {
    cerrar(server);
  }
}));

test('multipart: un _csrf inválido (antes o después del archivo) da 403 y no queda archivo ni fila', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    await sec.token(`/cobros/${cobro.id}`);
    const antes = new FormData();
    antes.append('_csrf', 'falso');
    antes.append('archivo', new Blob([archivoJpg()], { type: 'image/jpeg' }), 'x.jpg');
    const despues = new FormData();
    despues.append('archivo', new Blob([archivoJpg()], { type: 'image/jpeg' }), 'y.jpg');
    despues.append('_csrf', 'falso');
    for (const fd of [antes, despues]) {
      const r = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: fd });
      assert.equal(r.status, 403);
    }
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
    assert.deepEqual(archivosEn(dir), []);
  } finally {
    cerrar(server);
  }
}));

test('multipart: dos archivos, o un archivo con otro nombre de campo, dan 422 (no 500) y no guardan nada', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/cobros/${cobro.id}`);
    const dos = subida({ csrf: t, buffer: archivoJpg(), nombre: 'a.jpg' });
    dos.append('archivo', new Blob([archivoPng()], { type: 'image/png' }), 'b.png');
    const r1 = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: dos });
    assert.equal(r1.status, 422);

    const otroCampo = new FormData();
    otroCampo.append('_csrf', t);
    otroCampo.append('otro', new Blob([archivoJpg()], { type: 'image/jpeg' }), 'c.jpg');
    const r2 = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: otroCampo });
    assert.equal(r2.status, 422);
    assert.match(r2.text, /Envíe un solo archivo/);
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
    assert.deepEqual(archivosEn(dir), []);
  } finally {
    cerrar(server);
  }
}));

// Dos archivos: multer emite LIMIT_FILE_COUNT (files: 1), que mensajeDeSubida no traduce.
test('multipart: con dos archivos, el mensaje es «Envíe un solo archivo»', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const sec = cliente(base);
    await sec.entrar('secretaria');
    const t = await sec.token(`/cobros/${cobro.id}`);
    const dos = subida({ csrf: t, buffer: archivoJpg(), nombre: 'a.jpg' });
    dos.append('archivo', new Blob([archivoPng()], { type: 'image/png' }), 'b.png');
    const r = await sec.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: dos });
    assert.equal(r.status, 422);
    assert.match(r.text, /Envíe un solo archivo/);
  } finally {
    cerrar(server);
  }
}));

test('docente: la subida sin permiso no ejecuta multer, así que un archivo de 6 MB da 403 y no 422', () => conDir(async (dir) => {
  const db = newDb();
  const cobro = crearCobro(db);
  const { server, base } = await montarApp(db, dir);
  try {
    const docente = cliente(base);
    await docente.entrar('docente');
    const t = await docente.token('/estudiantes');
    const r = await docente.req('POST', `/cobros/${cobro.id}/comprobantes`, { multipart: subida({ csrf: t, buffer: archivoJpg(6 * MB), nombre: 'grande.jpg' }) });
    assert.equal(r.status, 403);
    assert.equal(contar(db, 'SELECT COUNT(*) AS n FROM comprobantes'), 0);
    assert.deepEqual(archivosEn(dir), []);
  } finally {
    cerrar(server);
  }
}));
