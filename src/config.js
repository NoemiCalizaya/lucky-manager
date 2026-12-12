'use strict';

const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const dbPath = process.env.LUCKY_DB || path.join(root, 'data', 'lucky.db');
// Con una base en memoria (o sin archivo) no hay "carpeta junto a la base": se usa data/ bajo la raíz del proyecto.
const carpetaBase = dbPath === ':memory:' || dbPath.startsWith('file:') ? path.join(root, 'data') : path.dirname(path.resolve(dbPath));

// Toda la configuración sensible sale de variables de entorno (ver .env.example).
module.exports = {
  root,
  port: Number(process.env.PORT) || 3000,
  dbPath,
  sessionSecret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  secureCookies: process.env.NODE_ENV === 'production',
  // Carpeta privada de los comprobantes (nunca dentro de public/). Por defecto, junto a la base de datos.
  comprobantesDir: path.resolve(process.env.COMPROBANTES_DIR || path.join(carpetaBase, 'comprobantes')),
  // Secreto compartido para el aviso de pago del banco (cabecera X-Webhook-Secret).
  webhookSecret: process.env.WEBHOOK_SECRET || '',
  // Dirección pública para los QR de registro, p. ej. https://app.luckymanager.com (si está vacío, usa la del servidor).
  publicUrl: (process.env.PUBLIC_URL || '').replace(/\/$/, ''),
  // 'mock' para desarrollo; 'bisa' cuando se tenga la documentación y la API Key del banco.
  qrProvider: process.env.QR_PROVIDER || 'mock',
  bisa: {
    apiUrl: process.env.BISA_API_URL || '',
    apiKey: process.env.BISA_API_KEY || '',
  },
  loginMaxAttempts: 5,
  loginLockMinutes: 15,
};
