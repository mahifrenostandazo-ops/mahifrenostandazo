'use strict';
// Diseño A4 común para factura (RIDE), proforma y cotización.
// Cada documento entrega sus datos ("spec") y este módulo los dibuja con el mismo formato:
// encabezado, cuadros de datos, tabla con una fila por producto, observaciones, totales y firmas.
const PDFDocument = require('pdfkit');
const path = require('path');
const fs = require('fs');

const LOGO = path.join(__dirname, '..', '..', '..', 'public', 'logo.png');
const GRIS = '#f1f5f9';
const BORDE = '#cbd5e1';
const TEXTO = '#111827';
const SUAVE = '#475569';

const ANCHO_PAG = 595.28;
const ALTO_PAG = 841.89;
const M = 40;
const W = ANCHO_PAG - 2 * M;
const X2 = M + W;
const LIMITE = ALTO_PAG - 48;

const COLS = [
  { t: 'N.°', w: 26, a: 'center' },
  { t: 'Código', w: 76, a: 'left' },
  { t: 'Nombre / Descripción', w: 168, a: 'left' },
  { t: 'Cantidad', w: 52, a: 'right' },
  { t: 'Precio Unitario', w: 64, a: 'right' },
  { t: 'Descuento', w: 56, a: 'right' },
  { t: 'Precio Total', w: 0, a: 'right' },
];
COLS[COLS.length - 1].w = W - COLS.slice(0, -1).reduce((a, c) => a + c.w, 0);

const f2 = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);

// Números con sus decimales reales (hasta 6) y un mínimo de `min`.
function num(v, min = 2) {
  const [a, b = ''] = Number(v || 0).toFixed(6).replace(/0+$/, '').split('.');
  const dec = b.padEnd(min, '0');
  return dec ? `${a}.${dec}` : a;
}

// Teléfono, correo, mensaje y logo del negocio (Configuración → Datos del negocio).
async function datosNegocio() {
  try {
    const { db } = require('../db');
    const fila = await db('app_state').where({ id: 1 }).first();
    const cfg = fila ? (JSON.parse(fila.data || '{}').config || {}) : {};
    const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(cfg.logo || '');
    return { ...cfg, telefono: cfg.tel || '', correo: cfg.email || '', pie: cfg.foot || '', logo: m ? Buffer.from(m[2], 'base64') : null };
  } catch {
    return {};
  }
}

function logoPorDefecto() {
  return fs.existsSync(LOGO) ? fs.readFileSync(LOGO) : null;
}

async function generarA4(s) {
  const COLOR = s.color;
  const doc = new PDFDocument({ size: 'A4', margins: { top: M, bottom: 20, left: M, right: M }, bufferPages: true,
    info: { Title: s.tituloPdf, Author: s.emisor.nombre } });
  const partes = [];
  doc.on('data', (b) => partes.push(b));
  const fin = new Promise((r) => doc.on('end', () => r(Buffer.concat(partes))));

  const fuente = (bold, size, color = TEXTO) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);
  const kv = (etiqueta, valor, x, y, w, size = 8.5) => {
    fuente(true, size).text(`${etiqueta} `, x, y, { width: w, continued: true, lineGap: 1 });
    fuente(false, size).text(String(valor ?? '') || '—', { lineGap: 1 });
    return doc.y + 2;
  };

  // ---------- Encabezado ----------
  let y = M;
  let lx = M;
  let finLogo = y;
  if (s.logo) {
    try { doc.image(s.logo, M, y, { fit: [70, 70] }); lx = M + 80; finLogo = y + 70; } catch { /* logo no soportado */ }
  }
  const anchoIzq = 302 - (lx - M);
  fuente(true, 15).text(s.emisor.nombre || '', lx, y, { width: anchoIzq, lineGap: 1 });
  if (s.emisor.comercial && s.emisor.comercial !== s.emisor.nombre) fuente(true, 10.5, COLOR).text(s.emisor.comercial, lx, doc.y + 1, { width: anchoIzq });
  let ly = doc.y + 4;
  for (const [k, v] of s.emisor.lineas || []) if (v) ly = kv(k, v, lx, ly, anchoIzq);
  if (s.emisor.contacto) { fuente(false, 8.5).text(s.emisor.contacto, lx, ly, { width: anchoIzq }); ly = doc.y + 2; }
  if (s.emisor.legales) fuente(false, 7.5, SUAVE).text(s.emisor.legales, lx, ly, { width: anchoIzq });
  const finIzq = Math.max(doc.y, finLogo);

  const rx = X2 - 205;
  fuente(true, 24, COLOR).text(s.titulo, rx, y - 2, { width: 205, align: 'right' });
  let ry = y + 32;
  for (const [k, v] of s.filasDer) {
    fuente(true, 8.5, SUAVE).text(k, rx, ry, { width: 100, align: 'right' });
    fuente(false, 8.5).text(String(v ?? ''), rx + 105, ry, { width: 100, align: 'right' });
    ry += 13;
  }
  y = Math.max(finIzq, ry) + 6;
  doc.moveTo(M, y).lineTo(X2, y).lineWidth(2).strokeColor(TEXTO).stroke().lineWidth(1);
  y += 10;

  // ---------- Banda (factura: clave de acceso y código de barras) ----------
  if (s.banda) {
    const alto = 54;
    doc.rect(M, y, W, alto).fillAndStroke(GRIS, BORDE);
    fuente(true, 8, SUAVE).text(s.banda.etiqueta, M + 10, y + 10, { width: 250, characterSpacing: 0.3 });
    fuente(false, 9).text(s.banda.texto, M + 10, y + 27, { width: 262, lineBreak: false });
    if (s.banda.barcode) doc.image(s.banda.barcode, X2 - 232, y + 8, { width: 222, height: alto - 16 });
    y += alto + 10;
  }

  // ---------- Cuadros de datos (cliente y, si aplica, transacción) ----------
  const cajas = s.cajas || [];
  if (cajas.length) {
    const anchoCaja = W / cajas.length;
    const altoTitulo = 20;
    doc.rect(M, y, W, altoTitulo).fillAndStroke(GRIS, BORDE);
    cajas.forEach((c, i) => fuente(true, 8, TEXTO).text(c.titulo, M + i * anchoCaja + 10, y + 6.5, { characterSpacing: 0.5 }));
    const y0 = y;
    y += altoTitulo + 7;
    let fondo = y;
    cajas.forEach((c, i) => {
      let cy = y;
      for (const [k, v] of c.filas) cy = kv(k, v, M + i * anchoCaja + 10, cy, anchoCaja - 20);
      fondo = Math.max(fondo, cy);
    });
    y = fondo + 5;
    doc.lineWidth(1).strokeColor(BORDE).rect(M, y0, W, y - y0).stroke();
    for (let i = 1; i < cajas.length; i++) doc.moveTo(M + i * anchoCaja, y0).lineTo(M + i * anchoCaja, y).stroke();
    y += 10;
  }

  // ---------- Medidas del bloque inferior ----------
  const textoNotas = s.observaciones.texto || '—';
  const altoFilaTot = 17;
  const altoTotal = 26;
  const anchoTot = 230;
  const altoTotales = s.totales.length * altoFilaTot + altoTotal;
  const anchoObs = W - anchoTot - 12;
  fuente(false, 8.5);
  const altoObs = 18 + doc.heightOfString(textoNotas, { width: anchoObs - 20 }) + 22
    + doc.heightOfString(s.letras, { width: anchoObs - 20 }) + 10;
  const altoCaja = Math.max(altoTotales, altoObs);
  const altoInferior = altoCaja + 14 + 62;

  // ---------- Tabla: una fila por producto ----------
  const xs = [];
  COLS.reduce((x, col) => { xs.push(x); return x + col.w; }, M);
  const altoCab = 26;
  let inicioTramo = y;
  const encabezadoTabla = () => {
    doc.rect(M, y, W, altoCab).fill(COLOR);
    COLS.forEach((col, i) => {
      fuente(true, 8.5, '#ffffff');
      const h = doc.heightOfString(col.t, { width: col.w - 10 });
      doc.text(col.t, xs[i] + 5, y + (altoCab - h) / 2, { width: col.w - 10, align: col.a });
    });
    y += altoCab;
    inicioTramo = y;
  };
  const cerrarTramo = () => {
    doc.lineWidth(0.8).strokeColor(BORDE).rect(M, inicioTramo, W, y - inicioTramo).stroke();
    for (const x of xs.slice(1)) doc.moveTo(x, inicioTramo).lineTo(x, y).stroke();
  };
  const continuacion = () => {
    doc.addPage();
    y = M;
    fuente(true, 11, COLOR).text(`${s.continuacion} (continuación)`, M, y, { width: W / 2 });
    fuente(false, 8.5, SUAVE).text(s.emisor.nombre || '', M + W / 2, y + 2, { width: W / 2, align: 'right' });
    y += 22;
  };
  encabezadoTabla();
  for (const valores of s.detalles) {
    fuente(false, 8.5);
    const h = Math.max(20, ...valores.map((v, i) => doc.heightOfString(String(v ?? ''), { width: COLS[i].w - 10 }) + 10));
    if (y + h > LIMITE) { cerrarTramo(); continuacion(); encabezadoTabla(); }
    valores.forEach((v, i) => fuente(false, 8.5).text(String(v ?? ''), xs[i] + 5, y + 5, { width: COLS[i].w - 10, align: COLS[i].a }));
    y += h;
    doc.lineWidth(0.8).strokeColor(BORDE).moveTo(M, y).lineTo(X2, y).stroke();
  }
  cerrarTramo();
  if (y + 12 + altoInferior > LIMITE) continuacion();
  y += 12;

  // ---------- Observaciones y totales ----------
  const yb = y;
  doc.rect(M, yb, anchoObs, altoCaja).fillAndStroke('#f8fafc', BORDE);
  fuente(true, 8, TEXTO).text(s.observaciones.titulo, M + 10, yb + 9, { width: anchoObs - 20, characterSpacing: 0.3 });
  fuente(false, 8.5, SUAVE).text(textoNotas, M + 10, doc.y + 5, { width: anchoObs - 20 });
  fuente(true, 8, TEXTO).text('SON:', M + 10, doc.y + 8);
  fuente(false, 8.5).text(s.letras, M + 10, doc.y + 3, { width: anchoObs - 20 });

  const tx = X2 - anchoTot;
  let fy = yb;
  doc.lineWidth(0.8);
  for (const [k, v] of s.totales) {
    doc.rect(tx, fy, 145, altoFilaTot).fillAndStroke(GRIS, BORDE);
    doc.rect(tx + 145, fy, anchoTot - 145, altoFilaTot).fillAndStroke('#ffffff', BORDE);
    fuente(true, 8.5).text(k, tx + 8, fy + 5, { width: 135 });
    fuente(false, 8.5).text(f2(v), tx + 150, fy + 5, { width: anchoTot - 158, align: 'right' });
    fy += altoFilaTot;
  }
  doc.rect(tx, fy, anchoTot, altoTotal).fill(COLOR);
  fuente(true, 11, '#ffffff').text(s.total.etiqueta, tx + 8, fy + 8, { width: 140 })
    .text(`$ ${f2(s.total.valor)}`, tx + 145, fy + 8, { width: anchoTot - 153, align: 'right' });

  // ---------- Firmas ----------
  const yf = yb + altoCaja + 14 + 34;
  doc.lineWidth(1).strokeColor(SUAVE);
  doc.moveTo(M + 20, yf).lineTo(M + 230, yf).stroke();
  doc.moveTo(X2 - 230, yf).lineTo(X2 - 20, yf).stroke();
  fuente(true, 8.5).text(s.firmas[0], M + 20, yf + 6, { width: 210, align: 'center' })
    .text(s.firmas[1], X2 - 230, yf + 6, { width: 210, align: 'center' });

  // ---------- Pie y marca de agua en todas las hojas ----------
  const rango = doc.bufferedPageRange();
  for (let i = 0; i < rango.count; i++) {
    doc.switchToPage(rango.start + i);
    if (s.marcaAgua) {
      doc.save().rotate(-35, { origin: [ANCHO_PAG / 2, ALTO_PAG / 2] }).opacity(0.13);
      fuente(true, 52, '#dc2626').text(s.marcaAgua, 0, ALTO_PAG / 2 - 30, { width: ANCHO_PAG, align: 'center', lineBreak: false });
      doc.restore().opacity(1);
    }
    const yp = ALTO_PAG - 36;
    doc.lineWidth(0.8).strokeColor(BORDE).moveTo(M, yp).lineTo(X2, yp).stroke();
    fuente(false, 7.5, SUAVE).text(s.pie, M, yp + 6, { width: W * 0.7, lineBreak: false });
    fuente(false, 7.5, SUAVE).text(`Página ${i + 1} de ${rango.count}`, M + W * 0.7, yp + 6, { width: W * 0.3, align: 'right', lineBreak: false });
  }

  doc.end();
  return fin;
}

module.exports = { generarA4, datosNegocio, logoPorDefecto, num, f2 };
