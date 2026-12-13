'use strict';
const { db } = require('./db');

async function auditar(req, accion, detalle = '') {
  try {
    await db('auditoria').insert({
      usuario_id: req?.user?.id || null,
      usuario_nombre: req?.user?.nombre || '—',
      accion: String(accion).slice(0, 80),
      detalle: typeof detalle === 'string' ? detalle : JSON.stringify(detalle),
      ip: req?.ip || null,
    });
  } catch (e) {
    console.error('No se pudo registrar auditoría:', e.message);
  }
}

module.exports = { auditar };
