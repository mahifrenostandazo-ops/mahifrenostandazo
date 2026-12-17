'use strict';
const config = require('./config');
const { crearApp, prepararBase } = require('./app');
const emision = require('./sri/emision');

(async () => {
  await prepararBase();
  const app = crearApp();
  app.listen(config.port, () => {
    console.log(`Mahifrenos Tandazo escuchando en http://localhost:${config.port}`);
  });
  // Contingencia: reintenta envíos pendientes al iniciar y luego periódicamente.
  emision.procesarPendientes().catch((e) => console.error('Pendientes SRI:', e.message));
  emision.iniciarWorker();
  // Excel de ventas guardado solo en la carpeta del negocio (si está activado).
  require('./reportes/excelAuto').iniciar();
})().catch((e) => {
  console.error('No se pudo iniciar el servidor:', e.message);
  process.exit(1);
});
