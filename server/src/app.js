'use strict';
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const bcrypt = require('bcryptjs');
const config = require('./config');
const { db, migrate } = require('./db');
const emision = require('./sri/emision');
const { enviarComprobante, smtpConfigurado } = require('./correo');

async function prepararBase() {
  await migrate();
  if (!(await db('usuarios').first())) {
    // Primer arranque: crea el administrador. La contraseña se toma de ADMIN_INITIAL_PASSWORD
    // o se genera al azar y se muestra una sola vez en la consola del servidor.
    const pass = config.adminInitialPassword || crypto.randomBytes(9).toString('base64url');
    await db('usuarios').insert({ nombre: 'Administrador', usuario: 'admin', rol: 'Administrador', password_hash: await bcrypt.hash(pass, 12) });
    if (!config.isTest) console.log(`\n*** Usuario inicial creado: admin / ${config.adminInitialPassword ? '(ADMIN_INITIAL_PASSWORD)' : pass} — cámbiala al ingresar ***\n`);
  }
  emision.onAutorizado(async (id) => {
    const c = await db('comprobantes').where({ id }).first();
    if (smtpConfigurado() && c?.comprador_email && !c.email_enviado_at) await enviarComprobante(id);
  });
}

function crearApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // La interfaz actual usa React/Babel/Tailwind por CDN y Babel requiere 'unsafe-eval'.
        scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", 'https://cdn.tailwindcss.com', 'https://cdnjs.cloudflare.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        frameSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
      },
    },
  }));
  app.use(express.json({ limit: '5mb' }));
  app.get('/api/salud', (req, res) => res.json({ ok: true }));
  app.use('/api', require('./routes/base'));
  app.use('/api', require('./routes/documentos'));
  app.use('/api', require('./routes/catalogo'));
  app.use('/api', require('./routes/sri'));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));
  app.use(express.static(path.join(__dirname, '..', '..', 'public'), { index: 'index.html' }));

  // Manejo seguro de errores: sin trazas internas hacia el cliente.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Error interno del servidor' : err.message, detalles: err.detalles });
  });
  return app;
}

module.exports = { crearApp, prepararBase };
