'use strict';

const config = require('./config');
const { createApp } = require('./app');

if (!process.env.SESSION_SECRET) {
  console.warn('[aviso] SESSION_SECRET no está definido: las sesiones se cerrarán al reiniciar el servidor.');
}
if (!config.webhookSecret) {
  console.warn('[aviso] WEBHOOK_SECRET no está definido: el aviso de pagos del banco estará deshabilitado.');
}

const app = createApp();
app.listen(config.port, () => {
  console.log(`Lucky Manager escuchando en http://localhost:${config.port}`);
});
