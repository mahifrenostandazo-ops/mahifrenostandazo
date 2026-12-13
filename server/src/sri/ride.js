'use strict';
// RIDE: Representación Impresa del Documento Electrónico (PDF).
const PDFDocument = require('pdfkit');
const bwipjs = require('bwip-js');
const path = require('path');
const fs = require('fs');
const { TARIFAS_IVA, FORMAS_PAGO } = require('./catalogos');
const { f2 } = require('./factura');

const LOGO = path.join(__dirname, '..', '..', '..', 'public', 'logo.png');

async function generarRide(c, { logo } = {}) {
  const d = JSON.parse(c.datos);
  const e = d.emisor;
  const barcode = await bwipjs.toBuffer({ bcid: 'code128', text: c.clave_acceso, scale: 2, height: 10, includetext: false });
  const doc = new PDFDocument({ size: 'A4', margin: 36 });
  const partes = [];
  doc.on('data', (b) => partes.push(b));
  const fin = new Promise((r) => doc.on('end', () => r(Buffer.concat(partes))));

  const autorizado = c.estado === 'AUTORIZADO';
  if (!autorizado) {
    doc.save().fontSize(46).fillColor('#d33').opacity(0.25).rotate(-30, { origin: [300, 420] })
      .text('SIN VALIDEZ TRIBUTARIA', 40, 400, { width: 560, align: 'center' }).restore();
    doc.opacity(1).fillColor('black');
  }

  // Columna izquierda: logo y datos del emisor
  const logoBuf = logo || (fs.existsSync(LOGO) ? fs.readFileSync(LOGO) : null);
  if (logoBuf) { try { doc.image(logoBuf, 36, 36, { fit: [250, 90] }); } catch { /* logo no soportado */ } }
  doc.roundedRect(36, 135, 255, 130, 6).stroke();
  doc.fontSize(10).font('Helvetica-Bold').text(e.razon_social, 44, 143, { width: 240 });
  if (e.nombre_comercial) doc.font('Helvetica').text(e.nombre_comercial, { width: 240 });
  doc.fontSize(8).font('Helvetica')
    .text(`Dirección matriz: ${e.dir_matriz}`, { width: 240 })
    .text(`Dirección sucursal: ${d.establecimiento.direccion}`, { width: 240 });
  if (e.contribuyente_especial) doc.text(`Contribuyente especial Nro: ${e.contribuyente_especial}`);
  doc.text(`Obligado a llevar contabilidad: ${e.obligado_contabilidad ? 'SI' : 'NO'}`);
  if (e.agente_retencion) doc.text(`Agente de retención Resolución No. ${e.agente_retencion}`);
  if (e.regimen === 'RIMPE_EMPRENDEDOR') doc.text('CONTRIBUYENTE RÉGIMEN RIMPE');
  if (e.regimen === 'RIMPE_NEGOCIO_POPULAR') doc.text('CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE');

  // Columna derecha: datos tributarios
  const x = 300; const w = 259;
  doc.roundedRect(x, 36, w, 229, 6).stroke();
  doc.fontSize(10).font('Helvetica-Bold').text(`R.U.C.: ${e.ruc}`, x + 8, 44)
    .fontSize(13).text('FACTURA', x + 8, 62)
    .fontSize(10).text(`No. ${c.estab}-${c.pto_emi}-${c.secuencial}`, x + 8, 80)
    .fontSize(8).text('NÚMERO DE AUTORIZACIÓN', x + 8, 98).font('Helvetica')
    .text(c.numero_autorizacion || 'PENDIENTE DE AUTORIZACIÓN', x + 8, 109, { width: w - 16 })
    .font('Helvetica-Bold').text('FECHA Y HORA DE AUTORIZACIÓN:', x + 8, 128).font('Helvetica')
    .text(c.fecha_autorizacion || '—', x + 150, 128)
    .font('Helvetica-Bold').text('AMBIENTE:', x + 8, 142).font('Helvetica').text(c.ambiente === 2 ? 'PRODUCCIÓN' : 'PRUEBAS', x + 150, 142)
    .font('Helvetica-Bold').text('EMISIÓN:', x + 8, 156).font('Helvetica').text('NORMAL', x + 150, 156)
    .font('Helvetica-Bold').text('CLAVE DE ACCESO', x + 8, 172);
  doc.image(barcode, x + 8, 185, { width: w - 16, height: 45 });
  doc.font('Helvetica').fontSize(7.5).text(c.clave_acceso, x + 8, 234, { width: w - 16, align: 'center' });

  // Comprador
  const cp = d.comprador;
  doc.rect(36, 275, 523, 44).stroke();
  doc.fontSize(8.5).font('Helvetica-Bold').text('Razón social / Nombres y apellidos:', 44, 282).font('Helvetica').text(cp.razonSocial, 200, 282, { width: 350 })
    .font('Helvetica-Bold').text('Identificación:', 44, 296).font('Helvetica').text(cp.identificacion, 200, 296)
    .font('Helvetica-Bold').text('Fecha emisión:', 350, 296).font('Helvetica').text(c.fecha_emision, 430, 296);
  if (cp.direccion) doc.font('Helvetica-Bold').text('Dirección:', 44, 308).font('Helvetica').text(cp.direccion, 200, 308, { width: 350 });

  // Detalle
  const cols = [[36, 60, 'Cód. principal'], [96, 45, 'Cant.'], [141, 220, 'Descripción'], [361, 60, 'P. unitario'], [421, 60, 'Descuento'], [481, 78, 'P. total']];
  let y = 330;
  doc.rect(36, y, 523, 16).fillAndStroke('#eee', '#000').fillColor('black').font('Helvetica-Bold').fontSize(8);
  for (const [cx, cw, t] of cols) doc.text(t, cx + 3, y + 4, { width: cw - 6 });
  y += 16;
  doc.font('Helvetica');
  for (const it of d.detalles) {
    const h = Math.max(14, doc.heightOfString(it.descripcion, { width: 214 }) + 6);
    if (y + h > 700) { doc.addPage(); y = 36; }
    const vals = [it.codigoPrincipal, String(it.cantidad), it.descripcion, Number(it.precioUnitario).toFixed(2), f2(it.descuento), f2(it.precioTotalSinImpuesto)];
    cols.forEach(([cx, cw], i) => doc.text(vals[i], cx + 3, y + 3, { width: cw - 6, align: i >= 3 ? 'right' : 'left' }));
    doc.rect(36, y, 523, h).stroke();
    y += h;
  }

  // Totales
  y += 8;
  if (y > 600) { doc.addPage(); y = 36; }
  const filas = [];
  for (const g of d.totalConImpuestos) filas.push([`SUBTOTAL ${TARIFAS_IVA[g.codigoPorcentaje]?.nombre || g.codigoPorcentaje}`, g.baseImponible]);
  filas.push(['SUBTOTAL SIN IMPUESTOS', d.totalSinImpuestos], ['TOTAL DESCUENTO', d.totalDescuento]);
  for (const g of d.totalConImpuestos) if (g.valor > 0) filas.push([TARIFAS_IVA[g.codigoPorcentaje]?.nombre || 'IVA', g.valor]);
  filas.push(['VALOR TOTAL', d.importeTotal]);
  let ty = y;
  doc.fontSize(8.5);
  for (const [k, v] of filas) {
    doc.rect(361, ty, 120, 14).stroke().rect(481, ty, 78, 14).stroke();
    doc.font(k === 'VALOR TOTAL' ? 'Helvetica-Bold' : 'Helvetica').text(k, 365, ty + 3, { width: 112 }).text(f2(v), 485, ty + 3, { width: 70, align: 'right' });
    ty += 14;
  }

  // Información adicional y forma de pago
  let iy = y;
  const info = Object.entries(d.infoAdicional || {});
  if (info.length) {
    doc.font('Helvetica-Bold').text('Información adicional', 40, iy); iy += 12;
    doc.font('Helvetica');
    for (const [k, v] of info) { doc.text(`${k}: ${v}`, 40, iy, { width: 300 }); iy += 12; }
    iy += 6;
  }
  doc.font('Helvetica-Bold').text('Forma de pago', 40, iy).text('Valor', 270, iy); iy += 12;
  doc.font('Helvetica');
  for (const p of d.pagos) {
    doc.text(FORMAS_PAGO[p.formaPago] || FORMAS_PAGO[Number(p.formaPago)] || p.formaPago, 40, iy, { width: 225 }).text(f2(p.total), 270, iy);
    iy += 12;
  }

  doc.end();
  return fin;
}

module.exports = { generarRide };
