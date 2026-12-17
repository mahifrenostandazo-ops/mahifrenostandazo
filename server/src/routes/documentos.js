'use strict';
// PDF A4 de documentos comerciales (proforma) guardados en el estado de la aplicación.
const express = require('express');
const { db } = require('../db');
const { requerirSesion, soloAdmin } = require('../auth');
const { auditar } = require('../auditoria');
const { generarDocumentoComercial, TIPOS } = require('../pdf/comercial');
const { generarExcelVentas } = require('../reportes/excelVentas');
const { rango, facturasDelRango, enviarZipFacturas } = require('../reportes/archivoFacturas');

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
  const fila = await db('app_state').where({ id: 1 }).first();
  const estado = fila ? JSON.parse(fila.data || '{}') : {};
  const docs = estado.docs || [];
  const refs = docs.filter((d) => d.fe).map((d) => d.id);
  const estadosSri = new Map();
  for (let i = 0; i < refs.length; i += 500) {
    const filas = await db('comprobantes').whereIn('ref_local', refs.slice(i, i + 500)).select('ref_local', 'estado');
    for (const c of filas) estadosSri.set(c.ref_local, c.estado);
  }
  const xlsx = await generarExcelVentas(docs, estadosSri, { negocio: estado.config?.name });
  await auditar(req, 'EXCEL_VENTAS', `${docs.length} documentos`);
  const hoy = new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="ventas-${hoy}.xlsx"`);
  res.send(xlsx);
});

// .zip con el PDF y el XML de las facturas del período, en carpetas Año / Mes / Día.
r.get('/reportes/facturas.zip', requerirSesion, soloAdmin, async (req, res) => {
  const per = rango({ periodo: String(req.query.periodo || ''), mes: req.query.mes ? String(req.query.mes) : '' });
  if (!per) return res.status(400).json({ error: 'Período no válido' });
  const ids = await facturasDelRango(per);
  if (!ids.length) return res.status(404).json({ error: 'No hay facturas en ese período.' });
  await auditar(req, 'ARCHIVO_FACTURAS', `${ids.length} facturas del ${per.desde} al ${per.hasta}`);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="facturas-${per.nombre}.zip"`);
  try {
    await enviarZipFacturas(ids, res);
  } catch (e) {
    console.error('Error al armar el archivo de facturas:', e);
    res.destroy(e); // corta la descarga para que no quede un .zip incompleto como si estuviera bien
  }
});

module.exports = r;
