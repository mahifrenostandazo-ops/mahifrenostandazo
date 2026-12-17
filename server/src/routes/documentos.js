'use strict';
// PDF A4 de documentos comerciales (proforma) guardados en el estado de la aplicación.
const express = require('express');
const { db } = require('../db');
const { requerirSesion, soloAdmin } = require('../auth');
const { auditar } = require('../auditoria');
const { generarDocumentoComercial, TIPOS } = require('../pdf/comercial');
const excelAuto = require('../reportes/excelAuto');

const { excelDesdeBase } = excelAuto;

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

// Excel con el historial de ventas por día, semana, mes y año (solo administradores).
r.get('/reportes/ventas.xlsx', requerirSesion, soloAdmin, async (req, res) => {
  const { xlsx, total } = await excelDesdeBase();
  await auditar(req, 'EXCEL_VENTAS', `${total} documentos`);
  const hoy = new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="ventas-${hoy}.xlsx"`);
  res.send(xlsx);
});

// Dónde y cuándo se guardó solo el Excel (para el aviso de Inicio).
r.get('/reportes/excel-auto', requerirSesion, soloAdmin, (req, res) => res.json(excelAuto.info()));

module.exports = r;
