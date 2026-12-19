'use strict';
// Fotos de productos y catálogo A4 (PDF).
const express = require('express');
const multer = require('multer');
const { db } = require('../db');
const { requerirSesion, soloAdmin } = require('../auth');
const { auditar } = require('../auditoria');
const { generarCatalogo } = require('../pdf/catalogo');

const r = express.Router();
const subida = multer({ storage: multer.memoryStorage(), limits: { fileSize: 3 * 1024 * 1024, files: 1 } });
const ID = /^[A-Za-z0-9_-]{1,40}$/;

// Solo JPEG o PNG reales (se revisan los primeros bytes, no solo el nombre).
function tipoImagen(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

r.get('/productos/:id/foto', requerirSesion, async (req, res) => {
  if (!ID.test(req.params.id)) return res.status(400).json({ error: 'Producto no válido' });
  const f = await db('producto_fotos').where({ producto_id: req.params.id }).first();
  if (!f) return res.status(404).json({ error: 'El producto no tiene foto' });
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.send(Buffer.from(f.datos));
});

r.put('/productos/:id/foto', requerirSesion, soloAdmin, subida.single('foto'), async (req, res) => {
  if (!ID.test(req.params.id)) return res.status(400).json({ error: 'Producto no válido' });
  const b = req.file?.buffer;
  const mime = b && tipoImagen(b);
  if (!mime) return res.status(400).json({ error: 'La foto debe ser una imagen JPG o PNG.' });
  const fila = { producto_id: req.params.id, mime, datos: b, updated_at: new Date() };
  await db('producto_fotos').insert(fila).onConflict('producto_id').merge();
  await auditar(req, 'FOTO_PRODUCTO', req.params.id);
  res.json({ ok: true, version: Date.now() });
});

r.delete('/productos/:id/foto', requerirSesion, soloAdmin, async (req, res) => {
  if (!ID.test(req.params.id)) return res.status(400).json({ error: 'Producto no válido' });
  await db('producto_fotos').where({ producto_id: req.params.id }).del();
  res.json({ ok: true });
});

// Catálogo A4 con los productos guardados (opcional: ?cat=CATEGORIA&q=texto).
r.get('/catalogo.pdf', requerirSesion, async (req, res) => {
  const fila = await db('app_state').where({ id: 1 }).first();
  const estado = fila ? JSON.parse(fila.data || '{}') : {};
  const cat = String(req.query.cat || '').slice(0, 80);
  const q = String(req.query.q || '').toLowerCase().slice(0, 80);
  const productos = (estado.products || [])
    .filter((p) => (!cat || p.cat === cat) && (!q || `${p.name} ${p.code} ${p.oem || ''} ${p.codVenta || ''}`.toLowerCase().includes(q)))
    .sort((a, b) => String(a.cat || '').localeCompare(String(b.cat || '')) || String(a.name).localeCompare(String(b.name)));
  if (!productos.length) return res.status(404).json({ error: 'No hay productos para el catálogo.' });
  const pdf = await generarCatalogo(productos, { categoria: cat });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="catalogo-productos.pdf"');
  res.send(pdf);
});

module.exports = r;
