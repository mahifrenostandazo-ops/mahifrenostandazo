'use strict';
// PDF A4 de documentos comerciales (proforma) guardados en el estado de la aplicación.
const express = require('express');
const { db } = require('../db');
const { requerirSesion } = require('../auth');
const { generarDocumentoComercial, TIPOS } = require('../pdf/comercial');

const r = express.Router();

r.get('/documentos/:tipo/:id/pdf', requerirSesion, async (req, res) => {
  const { tipo, id } = req.params;
  if (!TIPOS[tipo]) return res.status(404).json({ error: 'Tipo de documento no válido' });
  const fila = await db('app_state').where({ id: 1 }).first();
  const estado = fila ? JSON.parse(fila.data || '{}') : {};
  const d = (estado.docs || []).find((x) => x.id === id && x.type === tipo);
  if (!d) return res.status(404).json({ error: 'No se encontró el documento. Espera unos segundos a que se guarde e intenta de nuevo.' });
  const cliente = (estado.clients || []).find((c) => c.id === d.clientId);
  const emisor = await db('emisor').where({ id: 1 }).first();
  const pdf = await generarDocumentoComercial(tipo, d, cliente, emisor);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${tipo.toUpperCase()}-${String(d.num).replace(/[^A-Za-z0-9-]/g, '')}.pdf"`);
  res.send(pdf);
});

module.exports = r;
