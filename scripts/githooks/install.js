#!/usr/bin/env node
'use strict';

// Configura git para que use los hooks de scripts/githooks (post-checkout y
// post-merge, que corren `npm install` automáticamente cuando hace falta).
// Se ejecuta solo: npm corre este script en el paso "prepare" de
// `npm install`, así que no hay que hacer nada a mano después de clonar el
// repositorio o de crear un worktree nuevo.

const { execFileSync } = require('node:child_process');

try {
  execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { stdio: 'ignore' });
} catch {
  // No es un repositorio git (por ejemplo, el paquete instalado como
  // dependencia de otro proyecto). No hay nada que configurar.
  process.exit(0);
}

try {
  execFileSync('git', ['config', 'core.hooksPath', 'scripts/githooks']);
} catch (err) {
  console.error('No se pudo configurar core.hooksPath:', err.message);
}
