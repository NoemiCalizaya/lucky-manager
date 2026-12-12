// Hook PreToolUse del tester: solo le deja escribir dentro de test/.
//
// Claude Code pasa por la entrada estándar un JSON con la herramienta que se va
// a usar. Si salimos con código 2, la acción se bloquea y lo que escribamos en
// stderr le llega al agente como explicación.
// (Versión en Node del hook original en Python: aquí no hay Python instalado.)

const path = require('node:path');

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { raw += chunk; });
process.stdin.on('end', () => {
  let data = {};
  try { data = JSON.parse(raw || '{}'); } catch { /* entrada vacía: se trata como sin ruta */ }

  const filePath = (data.tool_input && data.tool_input.file_path) || '';
  const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
  const relative = path.relative(root, path.resolve(root, filePath));
  const first = relative.split(path.sep)[0];

  // Sin ruta, fuera del proyecto (empieza por "..") o fuera de test/: bloquear.
  if (!filePath || first === '..' || path.isAbsolute(relative) || first !== 'test') {
    process.stderr.write(
      'Bloqueado por el hook: el tester solo puede escribir en test/ y ha intentado escribir en ' +
      `${filePath ? relative : '(ruta vacía)'}. Explica el fallo en vez de arreglarlo.\n`
    );
    process.exit(2);
  }
  process.exit(0);
});
