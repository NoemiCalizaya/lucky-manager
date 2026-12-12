'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  rol TEXT NOT NULL CHECK (rol IN ('admin','secretaria','docente')),
  activo INTEGER NOT NULL DEFAULT 1,
  intentos_fallidos INTEGER NOT NULL DEFAULT 0,
  bloqueado_hasta TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categorias (
  codigo TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  edad_min INTEGER NOT NULL,
  edad_max INTEGER NOT NULL,
  monto_base INTEGER NOT NULL CHECK (monto_base >= 0),
  CHECK (edad_min <= edad_max)
);

CREATE TABLE IF NOT EXISTS configuracion (
  clave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tutores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  documento TEXT,
  celular TEXT NOT NULL,
  correo TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS estudiantes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombres TEXT NOT NULL,
  fecha_nacimiento TEXT NOT NULL,
  documento TEXT UNIQUE,
  colegio_curso TEXT,
  nivel_ingles TEXT CHECK (nivel_ingles IS NULL OR nivel_ingles IN ('ninguno','basico','intermedio')),
  alergias_medicas TEXT,
  contacto_emergencia_nombre TEXT NOT NULL,
  contacto_emergencia_celular TEXT NOT NULL,
  categoria_codigo TEXT NOT NULL REFERENCES categorias(codigo),
  categoria_manual INTEGER NOT NULL DEFAULT 0,
  descuento_pct INTEGER NOT NULL DEFAULT 0 CHECK (descuento_pct BETWEEN 0 AND 100),
  consentimiento_at TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo','retirado')),
  created_by INTEGER REFERENCES usuarios(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS estudiante_tutor (
  estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
  tutor_id INTEGER NOT NULL REFERENCES tutores(id) ON DELETE CASCADE,
  parentesco TEXT NOT NULL,
  responsable_pago INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (estudiante_id, tutor_id)
);

CREATE TABLE IF NOT EXISTS cobros (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  estudiante_id INTEGER NOT NULL REFERENCES estudiantes(id),
  periodo TEXT NOT NULL CHECK (periodo GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  categoria_codigo TEXT NOT NULL REFERENCES categorias(codigo),
  monto INTEGER NOT NULL CHECK (monto >= 0),
  vencimiento TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','pagado','anulado')),
  referencia TEXT NOT NULL UNIQUE,
  metodo_pago TEXT,
  pagado_at TEXT,
  pagado_monto INTEGER,
  UNIQUE (estudiante_id, periodo)
);

CREATE TABLE IF NOT EXISTS pagos_qr (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cobro_id INTEGER NOT NULL REFERENCES cobros(id),
  proveedor TEXT NOT NULL,
  qr_externo_id TEXT,
  payload TEXT NOT NULL,
  monto INTEGER NOT NULL,
  estado TEXT NOT NULL DEFAULT 'generado' CHECK (estado IN ('generado','pagado')),
  created_at TEXT NOT NULL
);

-- Cada aviso del banco se guarda una vez; evento_id único evita procesarlo dos veces.
CREATE TABLE IF NOT EXISTS notificaciones_banco (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  evento_id TEXT NOT NULL UNIQUE,
  referencia TEXT,
  monto INTEGER,
  banco_ref TEXT,
  pagador_nombre TEXT,
  pagador_cuenta TEXT,
  resultado TEXT NOT NULL,
  payload TEXT,
  recibido_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auditoria (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER,
  usuario TEXT NOT NULL,
  accion TEXT NOT NULL,
  entidad TEXT NOT NULL,
  entidad_id TEXT,
  detalle TEXT,
  created_at TEXT NOT NULL
);

-- Enlaces (y QR) que la academia entrega a los padres para pedir una inscripción.
CREATE TABLE IF NOT EXISTS enlaces_registro (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  etiqueta TEXT NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1,
  expira_at TEXT NOT NULL,
  created_by INTEGER REFERENCES usuarios(id),
  created_at TEXT NOT NULL
);

-- Solicitudes públicas. No son estudiantes hasta que la secretaría las aprueba; no generan cobros.
CREATE TABLE IF NOT EXISTS solicitudes_registro (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  enlace_id INTEGER REFERENCES enlaces_registro(id),
  nombres TEXT NOT NULL,
  fecha_nacimiento TEXT NOT NULL,
  categoria_codigo TEXT NOT NULL,
  datos TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','aprobada','rechazada')),
  motivo_rechazo TEXT,
  estudiante_id INTEGER REFERENCES estudiantes(id),
  revisado_by INTEGER REFERENCES usuarios(id),
  revisado_at TEXT,
  created_at TEXT NOT NULL
);

-- Comprobantes de pago (foto o PDF). Subirlos no paga el cobro: solo aprobarlos (una persona) lo hace.
-- El archivo vive fuera de public/, con nombre aleatorio; "archivo" es la ruta relativa dentro de data/comprobantes/.
CREATE TABLE IF NOT EXISTS comprobantes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cobro_id INTEGER NOT NULL REFERENCES cobros(id),
  archivo TEXT NOT NULL,
  nombre_original TEXT NOT NULL,
  mime TEXT NOT NULL,
  tamano INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  origen TEXT NOT NULL DEFAULT 'secretaria' CHECK (origen IN ('secretaria','tutor')),
  subido_por INTEGER REFERENCES usuarios(id),
  subido_at TEXT NOT NULL,
  monto INTEGER,
  fecha_pago TEXT,
  nro_operacion TEXT,
  nro_operacion_canon TEXT,
  nota TEXT,
  estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','aprobado','rechazado')),
  motivo_rechazo TEXT,
  revisado_por INTEGER REFERENCES usuarios(id),
  revisado_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_comprobantes_cobro ON comprobantes(cobro_id, estado);
CREATE INDEX IF NOT EXISTS idx_comprobantes_sha256 ON comprobantes(sha256);
CREATE INDEX IF NOT EXISTS idx_solicitudes_estado ON solicitudes_registro(estado);
CREATE INDEX IF NOT EXISTS idx_estudiantes_categoria ON estudiantes(categoria_codigo);
CREATE INDEX IF NOT EXISTS idx_cobros_estado ON cobros(estado, vencimiento);
CREATE INDEX IF NOT EXISTS idx_auditoria_fecha ON auditoria(created_at);
`;

const DEFAULT_CATEGORIES = [
  // Montos de ejemplo en Bs: confirmar con la academia desde la pantalla de Configuración.
  { codigo: 'ODI 1', nombre: 'ODI 1', edad_min: 4, edad_max: 7, monto_base: 250 },
  { codigo: 'ODI 2', nombre: 'ODI 2', edad_min: 8, edad_max: 12, monto_base: 250 },
  { codigo: 'ODI 3', nombre: 'ODI 3', edad_min: 13, edad_max: 16, monto_base: 300 },
];

const DEFAULT_CONFIG = {
  referencia_edad: 'registro', // 'registro' | 'inicio_anio'
  dia_vencimiento: '10',
  modo_pago: 'comprobantes', // 'comprobantes' | 'qr' (qr = Generar QR y aviso del banco activos)
  datos_pago: '', // texto libre: banco, cuenta, titular... lo edita el admin
};

// Fecha y hora locales en formato 'AAAA-MM-DD HH:MM:SS'.
function nowLocal(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`;
}

function seedDefaults(db) {
  const insCat = db.prepare(
    'INSERT OR IGNORE INTO categorias (codigo, nombre, edad_min, edad_max, monto_base) VALUES (?, ?, ?, ?, ?)'
  );
  for (const c of DEFAULT_CATEGORIES) {
    insCat.run(c.codigo, c.nombre, c.edad_min, c.edad_max, c.monto_base);
  }
  const insCfg = db.prepare('INSERT OR IGNORE INTO configuracion (clave, valor) VALUES (?, ?)');
  for (const [clave, valor] of Object.entries(DEFAULT_CONFIG)) insCfg.run(clave, valor);
}

// Abre (o crea) la base SQLite y deja el esquema listo. ':memory:' sirve para pruebas.
function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  migrate(db);
  seedDefaults(db);
  return db;
}

// Forma canónica del número de operación para detectar repetidos aunque se escriba distinto:
// minúsculas, solo letras y dígitos (sin espacios, guiones, puntos ni barras) y sin ceros a la izquierda.
// Si queda vacío, el número no sirve.
function canonizarOperacion(texto) {
  return String(texto == null ? '' : texto).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/^0+/, '');
}

// Cambios mínimos para bases creadas con una versión anterior del esquema (CREATE TABLE IF NOT EXISTS no las alcanza).
function migrate(db) {
  const columnas = db.prepare('PRAGMA table_info(comprobantes)').all().map((c) => c.name);
  if (!columnas.includes('nro_operacion_canon')) {
    db.exec('ALTER TABLE comprobantes ADD COLUMN nro_operacion_canon TEXT');
    const aprobados = db.prepare("SELECT id, nro_operacion FROM comprobantes WHERE nro_operacion IS NOT NULL").all();
    const upd = db.prepare('UPDATE comprobantes SET nro_operacion_canon = ? WHERE id = ?');
    for (const a of aprobados) upd.run(canonizarOperacion(a.nro_operacion) || null, a.id);
  }
  db.exec('DROP INDEX IF EXISTS idx_comprobantes_operacion_aprobada');
  // Un mismo número de operación (en su forma canónica) no puede estar en dos comprobantes aprobados.
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_comprobantes_operacion_canon_aprobada ON comprobantes(nro_operacion_canon) WHERE estado = 'aprobado'");
}

// Ejecuta fn dentro de una transacción; si lanza error, deshace todo.
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Normaliza valores para SQLite: undefined -> null, booleanos -> 0/1.
function sqlValue(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}

// Solo se usa con nombres de tabla y columna definidos en el código, nunca con texto del usuario.
function insertRow(db, table, row) {
  const cols = Object.keys(row);
  const sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
  const res = db.prepare(sql).run(...cols.map((c) => sqlValue(row[c])));
  return Number(res.lastInsertRowid);
}

function updateRow(db, table, idColumn, id, row) {
  const cols = Object.keys(row);
  if (cols.length === 0) return;
  const sql = `UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE ${idColumn} = ?`;
  db.prepare(sql).run(...cols.map((c) => sqlValue(row[c])), id);
}

module.exports = {
  openDatabase,
  tx,
  insertRow,
  updateRow,
  nowLocal,
  canonizarOperacion,
  DEFAULT_CONFIG,
  DEFAULT_CATEGORIES,
};
