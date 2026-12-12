#!/usr/bin/env node
'use strict';

// Corre `npm install` automáticamente cuando `package.json` o
// `package-lock.json` cambiaron en un cambio de rama (post-checkout) o en
// un merge/pull (post-merge). Así nadie se queda con dependencias viejas
// (por ejemplo, olvidar `npm install` después de bajar la funcionalidad de
// comprobantes, que agregó `multer`).
//
// Lo invocan los scripts post-checkout y post-merge de esta misma carpeta.
// No lo ejecutes a mano.

const { execFileSync } = require('node:child_process');

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function archivosQueCambiaron(desde, hasta) {
  if (!desde || !hasta) return [];
  try {
    return git(['diff', '--name-only', desde, hasta]).split('\n').filter(Boolean);
  } catch {
    // Por ejemplo, un checkout inicial sin commit anterior (desde = 40 ceros).
    return [];
  }
}

const [hook, a1, a2, a3] = process.argv.slice(2);

let desde;
let hasta;

if (hook === 'post-checkout') {
  const [prevHead, nuevoHead, esCambioDeRama] = [a1, a2, a3];
  // Git llama a este hook también al hacer checkout de un archivo suelto;
  // en ese caso el tercer argumento es "0" y no nos interesa.
  if (esCambioDeRama !== '1') process.exit(0);
  desde = prevHead;
  hasta = nuevoHead;
} else if (hook === 'post-merge') {
  // ORIG_HEAD apunta al commit anterior al merge/pull que se acaba de aplicar.
  desde = 'ORIG_HEAD';
  hasta = 'HEAD';
} else {
  process.exit(0);
}

const cambiaron = archivosQueCambiaron(desde, hasta);
const relevante = cambiaron.includes('package.json') || cambiaron.includes('package-lock.json');
if (!relevante) process.exit(0);

console.log('package.json cambió: corriendo npm install...');
try {
  execFileSync('npm', ['install'], { stdio: 'inherit', shell: true });
} catch {
  console.error('npm install falló. Córrelo a mano con: npm install');
  // No bloqueamos el checkout/merge por esto.
}
