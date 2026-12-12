'use strict';

// Uso:
//   npm run manage -- init
//   npm run manage -- crear-usuario <usuario> <admin|secretaria|docente> "<nombre completo>"
//   npm run manage -- cambiar-password <usuario>
//   npm run manage -- cobros <AAAA-MM>
//
// La contraseña se pide por consola (no aparece en el historial de comandos).

const readline = require('node:readline');
const config = require('../src/config');
const { openDatabase } = require('../src/db');
const { hashPassword } = require('../src/auth');
const { generarCobros } = require('../src/services/billing');
const { currentPeriod } = require('../src/categories');

function pedirPassword(prompt) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(prompt, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

async function main() {
  const [comando, ...args] = process.argv.slice(2);
  const db = openDatabase(config.dbPath);

  if (comando === 'init') {
    console.log(`Base de datos lista en ${config.dbPath}`);
    return;
  }

  if (comando === 'crear-usuario') {
    const [username, rol, ...nombrePartes] = args;
    const nombre = nombrePartes.join(' ');
    if (!username || !['admin', 'secretaria', 'docente'].includes(rol) || !nombre) {
      console.error('Uso: crear-usuario <usuario> <admin|secretaria|docente> "<nombre completo>"');
      process.exitCode = 1;
      return;
    }
    const password = await pedirPassword('Contraseña (mínimo 8 caracteres): ');
    if (password.length < 8) {
      console.error('La contraseña debe tener al menos 8 caracteres.');
      process.exitCode = 1;
      return;
    }
    const createdAt = new Date().toISOString();
    db.prepare('INSERT INTO usuarios (username, nombre, password_hash, rol, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(username, nombre, hashPassword(password), rol, createdAt);
    console.log(`Usuario "${username}" creado con rol ${rol}.`);
    return;
  }

  if (comando === 'cambiar-password') {
    const [username] = args;
    if (!username) {
      console.error('Uso: cambiar-password <usuario>');
      process.exitCode = 1;
      return;
    }
    const usuario = db.prepare('SELECT id FROM usuarios WHERE username = ?').get(username);
    if (!usuario) {
      console.error(`No existe el usuario "${username}".`);
      process.exitCode = 1;
      return;
    }
    const password = await pedirPassword('Nueva contraseña (mínimo 8 caracteres): ');
    if (password.length < 8) {
      console.error('La contraseña debe tener al menos 8 caracteres.');
      process.exitCode = 1;
      return;
    }
    // También quita el bloqueo por intentos fallidos.
    db.prepare('UPDATE usuarios SET password_hash = ?, intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = ?')
      .run(hashPassword(password), usuario.id);
    console.log(`Contraseña de "${username}" actualizada.`);
    return;
  }

  if (comando === 'cobros') {
    const periodo = args[0] || currentPeriod();
    const resultado = generarCobros(db, periodo, null);
    console.log(`Cobros de ${periodo}: ${resultado.creados} creados, ${resultado.omitidos} ya existían.`);
    return;
  }

  console.log('Comandos: init | crear-usuario | cambiar-password | cobros');
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
