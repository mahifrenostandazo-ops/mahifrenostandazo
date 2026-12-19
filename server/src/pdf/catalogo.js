'use strict';
// Catálogo de productos en hoja A4: 8 tarjetas por página (2 columnas x 4 filas) con foto,
// nombre, código original, código de venta y precio de venta con IVA.
const PDFDocument = require('pdfkit');
const { db } = require('../db');
const { TARIFAS_IVA } = require('../sri/catalogos');
const { datosNegocio, logoPorDefecto } = require('./a4');

const AZUL = '#1e2f55';
const FRANJA = '#4a6fa5';
const FONDO = '#eef2f7';
const BORDE = '#cbd5e1';
const TEXTO = '#111827';
const SUAVE = '#475569';
const VERDE = '#1f8a4c';
const INSIGNIAS = ['#c9963a', '#2f8f5b', '#3b6ea5', '#1e2f55'];

const ANCHO = 595.28;
const ALTO = 841.89;
const MX = 26;
const ARRIBA = 112;
const ABAJO = 794;
const COLS = 2;
const FILAS = 4;
const SEP = 12;
const CW = (ANCHO - 2 * MX - SEP) / COLS;
const CH = (ABAJO - ARRIBA - SEP * (FILAS - 1)) / FILAS;
const POR_PAGINA = COLS * FILAS;

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const precioConIva = (p) => r2((Number(p.price) || 0) * (1 + (TARIFAS_IVA[String(p.iva || '4')]?.tarifa || 0) / 100));
const dinero = (n) => `$${r2(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function colorInsignia(cat) {
  let h = 0;
  for (const ch of String(cat || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return INSIGNIAS[h % INSIGNIAS.length];
}

async function fotos(ids) {
  const mapa = new Map();
  for (let i = 0; i < ids.length; i += 200) {
    const filas = await db('producto_fotos').whereIn('producto_id', ids.slice(i, i + 200)).select('producto_id', 'datos');
    for (const f of filas) mapa.set(f.producto_id, Buffer.from(f.datos));
  }
  return mapa;
}

/**
 * @param {Array} productos productos del estado de la aplicación
 * @param {object} opciones { categoria, negocio, fotos (Map, para pruebas) }
 */
async function generarCatalogo(productos, opciones = {}) {
  const negocio = opciones.negocio || await datosNegocio();
  const mapaFotos = opciones.fotos || await fotos(productos.map((p) => p.id).filter(Boolean));
  const logo = opciones.logo !== undefined ? opciones.logo : (negocio.logo || logoPorDefecto());
  const anio = new Date(Date.now() - 5 * 3600 * 1000).getUTCFullYear();
  const frases = String(negocio.frasesCatalogo || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3);
  const paginas = Math.max(1, Math.ceil(productos.length / POR_PAGINA));

  const doc = new PDFDocument({ size: 'A4', margin: 0, autoFirstPage: false, info: { Title: 'Catálogo de productos', Author: negocio.name || '' } });
  const partes = [];
  doc.on('data', (b) => partes.push(b));
  const fin = new Promise((res) => doc.on('end', () => res(Buffer.concat(partes))));
  const fuente = (bold, size, color = TEXTO) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);

  const encabezado = (n) => {
    doc.rect(0, 0, ANCHO, 92).fill(AZUL);
    doc.rect(0, 92, ANCHO, 5).fill(FRANJA);
    doc.rect(0, 97, ANCHO, ABAJO + 6 - 97).fill(FONDO);
    // Logo en un recuadro claro
    doc.roundedRect(MX, 18, 70, 56, 6).fill('#ffffff');
    if (logo) {
      try { doc.image(logo, MX + 5, 22, { fit: [60, 48], align: 'center', valign: 'center' }); } catch { /* logo dañado: queda el recuadro */ }
    } else {
      fuente(true, 8, AZUL).text(negocio.name || 'LOGO', MX + 4, 38, { width: 62, align: 'center' });
    }
    doc.moveTo(MX + 84, 20).lineTo(MX + 84, 72).lineWidth(1).strokeColor('#5b78a8').stroke();
    fuente(true, 22, '#ffffff').text('CATÁLOGO DE PRODUCTOS', MX + 98, 24, { width: 330, lineBreak: false });
    const sub = `LISTADO Y PRECIOS • TEMPORADA ${anio}${opciones.categoria ? ` • ${String(opciones.categoria).toUpperCase()}` : ''}`;
    fuente(false, 10.5, '#c7d4ea').text(sub, MX + 98, 52, { width: 330, lineBreak: false, ellipsis: true });
    if (negocio.name) fuente(true, 8.5, '#9fb3d6').text(String(negocio.name).toUpperCase(), MX + 98, 68, { width: 330, lineBreak: false, ellipsis: true });
    fuente(true, 9.5, '#ffffff').text(`PÁGINA ${String(n).padStart(2, '0')}`, ANCHO - MX - 140, 24, { width: 140, align: 'right' });
    fuente(false, 7, '#c7d4ea').text('CÓDIGO ORIGINAL • CÓDIGO DE VENTA • NOMBRE • PRECIO', ANCHO - MX - 140, 46, { width: 140, align: 'right' });
  };

  const pie = () => {
    doc.rect(0, ABAJO + 6, ANCHO, ALTO - ABAJO - 6).fill(AZUL);
    const contacto = [negocio.tel, negocio.email, negocio.web].filter(Boolean).join('  •  ');
    const y = ABAJO + 22;
    let fx = ANCHO - MX;
    for (const fr of [...frases].reverse()) {
      fuente(true, 6.5, '#ffffff');
      const w = doc.widthOfString(fr.toUpperCase()) + 14;
      fx -= w;
      doc.roundedRect(fx, y - 4, w, 15, 4).lineWidth(0.8).strokeColor('#8ea6cf').stroke();
      doc.text(fr.toUpperCase(), fx, y, { width: w, align: 'center', lineBreak: false });
      fx -= 6;
    }
    if (contacto) {
      fuente(true, 7.5, '#ffffff').text('PEDIDOS Y CONSULTAS: ', MX, y, { continued: true, lineBreak: false });
      fuente(false, 7.5, '#dbe4f3').text(contacto, { lineBreak: false, width: Math.max(80, fx - MX - 10), ellipsis: true });
    }
  };

  const tarjeta = (p, x, y) => {
    doc.roundedRect(x, y, CW, CH, 8).fillAndStroke('#ffffff', BORDE);
    const fw = 104; const fh = CH - 24;
    doc.roundedRect(x + 12, y + 12, fw, fh, 6).fillAndStroke('#f3f6fa', '#dbe2ec');
    const foto = mapaFotos.get(p.id);
    let ok = false;
    if (foto) {
      try { doc.image(foto, x + 16, y + 16, { fit: [fw - 8, fh - 8], align: 'center', valign: 'center' }); ok = true; } catch { ok = false; }
    }
    if (!ok) fuente(false, 8, '#94a3b8').text('Sin foto', x + 12, y + 12 + fh / 2 - 4, { width: fw, align: 'center' });

    const tx = x + 12 + fw + 12; const tw = CW - (tx - x) - 10;
    let ty = y + 14;
    fuente(false, 7.5, SUAVE).text('NOMBRE:', tx, ty); ty += 11;
    fuente(true, 11, TEXTO).text(String(p.name || '').toUpperCase(), tx, ty, { width: tw, height: 40, ellipsis: true, lineGap: 0.5 });
    ty += Math.min(40, doc.heightOfString(String(p.name || '').toUpperCase(), { width: tw, lineGap: 0.5 })) + 6;
    fuente(false, 7.5, SUAVE).text(`CÓD. ORIGINAL: ${p.oem || '—'}`, tx, ty, { width: tw, lineBreak: false, ellipsis: true }); ty += 14;
    fuente(false, 7.5, SUAVE).text('CÓD. VENTA:', tx, ty + 2, { lineBreak: false });
    const cv = String(p.codVenta || p.code || '—');
    const bx = tx + doc.widthOfString('CÓD. VENTA:') + 5;
    fuente(true, 7.5, '#ffffff');
    const bw = Math.min(tw - (bx - tx), doc.widthOfString(cv) + 12);
    doc.roundedRect(bx, ty - 1, bw, 13, 3).fill(colorInsignia(p.cat));
    fuente(true, 7.5, '#ffffff').text(cv, bx, ty + 2, { width: bw, align: 'center', lineBreak: false, ellipsis: true });
    const py = y + CH - 42;
    fuente(false, 7.5, SUAVE).text('PRECIO:', tx, py);
    fuente(true, 18, VERDE).text(dinero(precioConIva(p)), tx, py + 10, { width: tw, lineBreak: false });
  };

  for (let pg = 0; pg < paginas; pg++) {
    doc.addPage({ size: 'A4', margin: 0 });
    encabezado(pg + 1);
    productos.slice(pg * POR_PAGINA, (pg + 1) * POR_PAGINA).forEach((p, i) => {
      const c = i % COLS; const f = Math.floor(i / COLS);
      tarjeta(p, MX + c * (CW + SEP), ARRIBA + f * (CH + SEP));
    });
    pie();
  }
  doc.end();
  return fin;
}

module.exports = { generarCatalogo, precioConIva };
