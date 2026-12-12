'use strict';

// Guardián de contexto para Claude Code (hooks Stop y PreCompact).
// - Mide el tamaño actual del contexto desde el transcript de la sesión.
// - Al pasar el umbral (CTX_WARN_PCT % de CTX_LIMIT_TOKENS):
//   1. escribe un borrador de handoff en docs/handoffs/ (automático);
//   2. en el hook Stop, pide a Claude completar el handoff una sola vez por sesión.
// Uso (desde los hooks): node scripts/ctx-guard.js stop | pre-compact
// Entrada: JSON por stdin con session_id, transcript_path, cwd.

const fs = require('node:fs');
const path = require('node:path');

const LIMIT = Number(process.env.CTX_LIMIT_TOKENS || 200000);
const WARN_PCT = Number(process.env.CTX_WARN_PCT || 80);
const MODE = process.argv[2] || 'stop';
const ULTIMOS_PROMPTS = 5;

function leerStdin() {
  try {
    return JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
}

function leerTranscript(file) {
  if (!file || !fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => {
    try { return [JSON.parse(l)]; } catch { return []; }
  });
}

// Tamaño del contexto = tokens del último mensaje del asistente (entrada + caché).
function tamanoContexto(entradas) {
  for (let i = entradas.length - 1; i >= 0; i--) {
    const u = entradas[i].message && entradas[i].message.usage;
    if (entradas[i].type === 'assistant' && u) {
      return (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
    }
  }
  return 0;
}

function textoDe(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  return '';
}

function resumenSesion(entradas) {
  const prompts = entradas
    .filter((e) => e.type === 'user' && e.message && !e.isMeta)
    .map((e) => textoDe(e.message.content).trim())
    .filter((t) => t && !t.startsWith('<'));
  const archivos = new Set();
  for (const e of entradas) {
    if (e.type !== 'assistant' || !e.message || !Array.isArray(e.message.content)) continue;
    for (const b of e.message.content) {
      if (b.type === 'tool_use' && b.input && b.input.file_path && ['Edit', 'Write', 'NotebookEdit'].includes(b.name)) {
        archivos.add(b.input.file_path);
      }
    }
  }
  const ultimaRespuesta = [...entradas].reverse().find((e) => e.type === 'assistant' && textoDe(e.message.content).trim());
  return {
    prompts: prompts.slice(-ULTIMOS_PROMPTS),
    archivos: [...archivos],
    ultimaRespuesta: ultimaRespuesta ? textoDe(ultimaRespuesta.message.content).trim() : '',
  };
}

function escribirBorrador(input, tokens, pct, resumen) {
  const raiz = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const dir = path.join(raiz, 'docs', 'handoffs');
  fs.mkdirSync(dir, { recursive: true });
  const ahora = new Date();
  const stamp = ahora.toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const sid = String(input.session_id || 'sin-sesion').slice(0, 8);
  const archivo = path.join(dir, `${stamp}-${sid}.md`);
  const lineas = [
    `# Handoff automático · ${ahora.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    '',
    `Contexto al generarse: ${tokens} tokens (${pct}% del límite de ${LIMIT}).`,
    `Sesión: ${sid}. Transcript: ${input.transcript_path || 'desconocido'}.`,
    '',
    '## Últimas peticiones de la dueña',
    ...(resumen.prompts.length ? resumen.prompts.map((p) => `- ${p.slice(0, 400).replace(/\s+/g, ' ')}`) : ['- (ninguna)']),
    '',
    '## Archivos creados o editados en la sesión',
    ...(resumen.archivos.length ? resumen.archivos.map((a) => `- ${a}`) : ['- (ninguno)']),
    '',
    '## Última respuesta del asistente',
    resumen.ultimaRespuesta ? resumen.ultimaRespuesta.slice(0, 1500) : '(sin texto)',
    '',
    '## Pendiente de completar por el asistente',
    '- Qué se estaba haciendo y en qué paso quedó.',
    '- Decisiones tomadas en esta sesión (pasar a docs/decisiones.md).',
    '- Siguiente paso concreto.',
    '',
  ];
  fs.writeFileSync(archivo, lineas.join('\n'), 'utf8');
  return path.relative(raiz, archivo).replace(/\\/g, '/');
}

function main() {
  const input = leerStdin();
  const entradas = leerTranscript(input.transcript_path);
  const tokens = tamanoContexto(entradas);
  const pct = Math.round((tokens / LIMIT) * 100);

  if (pct < WARN_PCT) return;

  const resumen = resumenSesion(entradas);
  const rel = escribirBorrador(input, tokens, pct, resumen);
  const aviso = `Contexto al ${pct}% (${tokens} de ${LIMIT} tokens). Se creó el borrador de handoff: ${rel}`;

  if (MODE === 'pre-compact') {
    process.stdout.write(JSON.stringify({ systemMessage: aviso }));
    return;
  }

  // Stop: pedir a Claude que complete el handoff, una sola vez por sesión.
  if (input.stop_hook_active) return;
  const raiz = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const marca = path.join(raiz, '.claude', 'ctx-guard', `${input.session_id || 'sin-sesion'}.hecho`);
  if (fs.existsSync(marca)) return;
  fs.mkdirSync(path.dirname(marca), { recursive: true });
  fs.writeFileSync(marca, new Date().toISOString(), 'utf8');

  const reason = [
    `El contexto está al ${pct}% del límite. Completa el borrador de handoff en ${rel}:`,
    '1) Qué se estaba trabajando, en qué paso quedó y el siguiente paso concreto.',
    '2) Decisiones tomadas en esta sesión; agrégalas a docs/decisiones.md.',
    '3) Specs o casos QA pendientes de esta sesión (docs/specs/ y docs/qa.md).',
    '4) Actualiza la sección «Estado» de HANDOFF.md con un enlace a ese borrador.',
    'No inicies trabajo nuevo. Cuando termines, responde en una línea con la ruta del handoff.',
  ].join('\n');
  process.stdout.write(JSON.stringify({ decision: 'block', reason, systemMessage: aviso }));
}

try {
  main();
} catch (err) {
  // Un fallo del guardián nunca debe bloquear la sesión.
  process.stderr.write(`ctx-guard: ${err.message}\n`);
}
