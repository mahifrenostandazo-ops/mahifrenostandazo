'use strict';
// RIDE: Representación Impresa del Documento Electrónico, en hoja A4.
// Diseño basado en el boceto del negocio, con los datos que exige el SRI
// (clave de acceso con código de barras, número y fecha de autorización, ambiente, emisión).
const PDFDocument = require('pdfkit');
const bwipjs = require('bwip-js');
const path = require('path');
const fs = require('fs');
const { TARIFAS_IVA, FORMAS_PAGO } = require('./catalogos');
const { f2 } = require('./factura');
const { numeroALetras } = require('./letras');

const LOGO = path.join(__dirname, '..', '..', '..', 'public', 'logo.png');

const AZUL = '#1e3a8a';
const GRIS = '#f1f5f9';
const BORDE = '#cbd5e1';
const TEXTO = '#111827';
const SUAVE = '#475569';

const ANCHO_PAG = 595.28;
const ALTO_PAG = 841.89;
const M = 40; // margen
const W = ANCHO_PAG - 2 * M; // ancho útil
const X2 = M + W;
const LIMITE = ALTO_PAG - 48; // donde termina el contenido (debajo va el pie)

// Columnas de la tabla de detalle (la última toma el ancho restante).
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

// Números: muestra los decimales reales (hasta 6) con un mínimo de `min`.
function num(v, min = 2) {
  const [a, b = ''] = Number(v || 0).toFixed(6).replace(/0+$/, '').split('.');
  const dec = b.padEnd(min, '0');
  return dec ? `${a}.${dec}` : a;
}

function sumarPlazo(fecha, plazo, unidad) {
  const [d, m, a] = String(fecha).split('/').map(Number);
  if (!d || !plazo) return fecha;
  const f = new Date(a, m - 1, d);
  if (/mes/i.test(unidad || '')) f.setMonth(f.getMonth() + Number(plazo));
  else f.setDate(f.getDate() + Number(plazo));
  return `${String(f.getDate()).padStart(2, '0')}/${String(f.getMonth() + 1).padStart(2, '0')}/${f.getFullYear()}`;
}

function fechaHora(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2}:\d{2})/.exec(iso || '');
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}` : (iso || '');
}

// Teléfono y correo del negocio (pantalla Configuración → Datos del negocio).
async function contactoNegocio() {
  try {
    const { db } = require('../db');
    const fila = await db('app_state').where({ id: 1 }).first();
    const cfg = fila ? (JSON.parse(fila.data || '{}').config || {}) : {};
    const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(cfg.logo || '');
    return { telefono: cfg.tel || '', correo: cfg.email || '', pie: cfg.foot || '', logo: m ? Buffer.from(m[2], 'base64') : null };
  } catch {
    return {};
  }
}

async function generarRide(c, opciones = {}) {
  const d = JSON.parse(c.datos);
  const e = d.emisor;
  const contacto = opciones.contacto || await contactoNegocio();
  const autorizado = c.estado === 'AUTORIZADO';
  const numero = `${c.estab}-${c.pto_emi}-${c.secuencial}`;
  const barcode = await bwipjs.toBuffer({ bcid: 'code128', text: c.clave_acceso, scale: 2, height: 9, includetext: false });

  const doc = new PDFDocument({ size: 'A4', margins: { top: M, bottom: 20, left: M, right: M }, bufferPages: true,
    info: { Title: `Factura ${numero}`, Author: e.razon_social } });
  const partes = [];
  doc.on('data', (b) => partes.push(b));
  const fin = new Promise((r) => doc.on('end', () => r(Buffer.concat(partes))));

  const fuente = (bold, size, color = TEXTO) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);
  // "Etiqueta: valor" con salto de línea; devuelve la y siguiente.
  const kv = (etiqueta, valor, x, y, w, size = 8.5) => {
    fuente(true, size).text(`${etiqueta} `, x, y, { width: w, continued: true, lineGap: 1 });
    fuente(false, size).text(String(valor ?? '') || '—', { lineGap: 1 });
    return doc.y + 2;
  };

  // ---------- Encabezado ----------
  let y = M;
  const logoBuf = opciones.logo || contacto.logo || (fs.existsSync(LOGO) ? fs.readFileSync(LOGO) : null);
  let lx = M;
  let finLogo = y;
  if (logoBuf) {
    try { doc.image(logoBuf, M, y, { fit: [70, 70] }); lx = M + 80; finLogo = y + 70; } catch { /* logo no soportado */ }
  }
  const anchoIzq = 302 - (lx - M);
  fuente(true, 15).text(e.razon_social, lx, y, { width: anchoIzq, lineGap: 1 });
  if (e.nombre_comercial && e.nombre_comercial !== e.razon_social) fuente(true, 10.5, AZUL).text(e.nombre_comercial, lx, doc.y + 1, { width: anchoIzq });
  let ly = doc.y + 4;
  ly = kv('RUC:', e.ruc, lx, ly, anchoIzq);
  ly = kv('Dirección Matriz:', e.dir_matriz, lx, ly, anchoIzq);
  const sucursal = d.establecimiento?.direccion;
  if (sucursal && sucursal !== e.dir_matriz) ly = kv('Dirección Sucursal:', sucursal, lx, ly, anchoIzq);
  const tc = [contacto.telefono && `Teléfono: ${contacto.telefono}`, contacto.correo && `Correo: ${contacto.correo}`].filter(Boolean).join('   |   ');
  if (tc) { fuente(false, 8.5).text(tc, lx, ly, { width: anchoIzq }); ly = doc.y + 2; }
  const legales = [`Obligado a llevar contabilidad: ${e.obligado_contabilidad ? 'SI' : 'NO'}`];
  if (e.contribuyente_especial) legales.push(`Contribuyente especial N.° ${e.contribuyente_especial}`);
  if (e.agente_retencion) legales.push(`Agente de retención Resolución N.° ${e.agente_retencion}`);
  if (e.regimen === 'RIMPE_EMPRENDEDOR') legales.push('CONTRIBUYENTE RÉGIMEN RIMPE');
  if (e.regimen === 'RIMPE_NEGOCIO_POPULAR') legales.push('CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE');
  fuente(false, 7.5, SUAVE).text(legales.join('   ·   '), lx, ly, { width: anchoIzq });
  const finIzq = Math.max(doc.y, finLogo);

  // Derecha: tipo de documento y datos del comprobante
  const rx = X2 - 205;
  fuente(true, 24, AZUL).text('FACTURA', rx, y - 2, { width: 205, align: 'right' });
  let ry = y + 32;
  const pagoCredito = (d.pagos || []).find((p) => p.plazo);
  const filasDer = [
    ['N.° de Factura:', numero],
    ['Fecha de Emisión:', c.fecha_emision],
    ['Fecha de Vencimiento:', pagoCredito ? sumarPlazo(c.fecha_emision, pagoCredito.plazo, pagoCredito.unidadTiempo) : c.fecha_emision],
    ['Ambiente:', c.ambiente === 2 ? 'PRODUCCIÓN' : 'PRUEBAS'],
    ['Emisión:', 'NORMAL'],
    ['Fecha de Autorización:', autorizado ? fechaHora(c.fecha_autorizacion) : 'PENDIENTE'],
  ];
  for (const [k, v] of filasDer) {
    fuente(true, 8.5, SUAVE).text(k, rx, ry, { width: 100, align: 'right' });
    fuente(false, 8.5).text(v, rx + 105, ry, { width: 100, align: 'right' });
    ry += 13;
  }
  y = Math.max(finIzq, ry) + 6;
  doc.moveTo(M, y).lineTo(X2, y).lineWidth(2).strokeColor(TEXTO).stroke().lineWidth(1);

  // ---------- Autorización y clave de acceso ----------
  y += 10;
  const altoClave = 54;
  doc.rect(M, y, W, altoClave).fillAndStroke(GRIS, BORDE);
  fuente(true, 8, SUAVE).text(autorizado ? 'N.° DE AUTORIZACIÓN / CLAVE DE ACCESO' : 'CLAVE DE ACCESO (PENDIENTE DE AUTORIZACIÓN)', M + 10, y + 10, { width: 250, characterSpacing: 0.3 });
  fuente(false, 9).text(c.numero_autorizacion || c.clave_acceso, M + 10, y + 27, { width: 262, lineBreak: false });
  doc.image(barcode, X2 - 232, y + 8, { width: 222, height: altoClave - 16 });
  y += altoClave + 10;

  // ---------- Cliente y transacción ----------
  const cp = d.comprador;
  const info = d.infoAdicional || {};
  const mitad = W / 2;
  const altoTitulo = 20;
  doc.rect(M, y, W, altoTitulo).fillAndStroke(GRIS, BORDE);
  fuente(true, 8, TEXTO).text('DATOS DEL CLIENTE', M + 10, y + 6.5, { characterSpacing: 0.5 })
    .text('DETALLES DE LA TRANSACCIÓN', M + mitad + 10, y + 6.5, { characterSpacing: 0.5 });
  const y0 = y;
  y += altoTitulo + 7;
  const anchoCol = mitad - 20;
  let cy = y;
  cy = kv('Razón Social / Nombres:', cp.razonSocial, M + 10, cy, anchoCol);
  cy = kv('RUC / C.I.:', cp.identificacion, M + 10, cy, anchoCol);
  cy = kv('Dirección:', cp.direccion || info['Dirección'], M + 10, cy, anchoCol);
  const contactoCli = [info['Teléfono'], cp.email || info.Email].filter(Boolean).join('  |  ');
  cy = kv('Teléfono / Correo:', contactoCli, M + 10, cy, anchoCol);
  let ty = y;
  const formas = (d.pagos || []).map((p) => {
    const nombre = FORMAS_PAGO[p.formaPago] || FORMAS_PAGO[Number(p.formaPago)] || p.formaPago;
    return d.pagos.length > 1 ? `${nombre} ($${f2(p.total)})` : nombre;
  }).join('; ');
  const guia = Object.entries(info).find(([k]) => /gu[ií]a|orden/i.test(k));
  ty = kv('Forma de Pago:', formas, M + mitad + 10, ty, anchoCol);
  ty = kv('Moneda:', 'USD $', M + mitad + 10, ty, anchoCol);
  ty = kv('Guía de Remisión / Orden:', guia ? guia[1] : '', M + mitad + 10, ty, anchoCol);
  ty = kv('Condición de Venta:', pagoCredito ? `Crédito (${pagoCredito.plazo} ${(pagoCredito.unidadTiempo || 'dias').replace('dias', 'días')})` : 'Contado', M + mitad + 10, ty, anchoCol);
  y = Math.max(cy, ty) + 5;
  doc.lineWidth(1).strokeColor(BORDE).rect(M, y0, W, y - y0).stroke()
    .moveTo(M + mitad, y0).lineTo(M + mitad, y).stroke();
  y += 10;

  // ---------- Bloque inferior (se mide antes para dejar todo cuadrado) ----------
  const mostrados = new Set(['Dirección', 'Teléfono', 'Email']);
  const notas = Object.entries(info).filter(([k]) => !mostrados.has(k) && !(guia && k === guia[0])).map(([k, v]) => `${k}: ${v}`);
  if (contacto.pie) notas.push(contacto.pie);
  const textoNotas = notas.join('\n') || '—';
  const letras = numeroALetras(d.importeTotal);

  const grupos = new Map();
  for (const g of d.totalConImpuestos || []) grupos.set(String(g.codigoPorcentaje), g);
  for (const cod of ['4', '0']) if (!grupos.has(cod)) grupos.set(cod, { codigoPorcentaje: cod, baseImponible: 0, valor: 0 });
  const orden = [...grupos.keys()].sort((a, b) => (TARIFAS_IVA[b]?.tarifa ?? 0) - (TARIFAS_IVA[a]?.tarifa ?? 0));
  const filasTot = [];
  for (const cod of orden) filasTot.push([`Subtotal ${TARIFAS_IVA[cod]?.nombre || cod}`, grupos.get(cod).baseImponible]);
  filasTot.push(['Subtotal sin Impuestos', d.totalSinImpuestos], ['Total Descuento', d.totalDescuento]);
  for (const cod of orden) {
    const g = grupos.get(cod);
    if ((TARIFAS_IVA[cod]?.tarifa ?? 0) > 0 && (g.valor > 0 || cod === '4')) filasTot.push([TARIFAS_IVA[cod].nombre, g.valor]);
  }
  const altoFilaTot = 17;
  const altoTotal = 26;
  const anchoTot = 230;
  const altoTotales = filasTot.length * altoFilaTot + altoTotal;
  const anchoObs = W - anchoTot - 12;
  fuente(false, 8.5);
  const altoObsTexto = 18 + doc.heightOfString(textoNotas, { width: anchoObs - 20 }) + 10 + 12
    + doc.font('Helvetica').heightOfString(letras, { width: anchoObs - 20 }) + 10;
  const altoCaja = Math.max(altoTotales, altoObsTexto);
  const altoFirmas = 62;
  const altoInferior = altoCaja + 14 + altoFirmas;

  // ---------- Tabla de detalle ----------
  const xs = [];
  COLS.reduce((x, col) => { xs.push(x); return x + col.w; }, M);
  const altoCab = 26;
  let inicioTramo = y;
  const encabezadoTabla = () => {
    doc.rect(M, y, W, altoCab).fill(AZUL);
    COLS.forEach((col, i) => {
      fuente(true, 8.5, '#ffffff');
      const h = doc.heightOfString(col.t, { width: col.w - 10 });
      doc.text(col.t, xs[i] + 5, y + (altoCab - h) / 2, { width: col.w - 10, align: col.a === 'left' ? 'left' : col.a });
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
    fuente(true, 11, AZUL).text(`FACTURA N.° ${numero} (continuación)`, M, y, { width: W / 2 });
    fuente(false, 8.5, SUAVE).text(e.razon_social, M + W / 2, y + 2, { width: W / 2, align: 'right' });
    y += 22;
  };
  const altoFilaMin = 20;
  // Completa con filas vacías hasta hasta, para que la tabla quede cuadrada.
  const rellenar = (hasta) => {
    doc.lineWidth(0.8).strokeColor(BORDE);
    while (y + altoFilaMin <= hasta) { y += altoFilaMin; doc.moveTo(M, y).lineTo(X2, y).stroke(); }
  };
  encabezadoTabla();
  (d.detalles || []).forEach((it, n) => {
    const valores = [String(n + 1), it.codigoPrincipal, it.descripcion, num(it.cantidad, 0), num(it.precioUnitario), f2(it.descuento), f2(it.precioTotalSinImpuesto)];
    fuente(false, 8.5);
    const h = Math.max(altoFilaMin, ...valores.map((v, i) => doc.heightOfString(String(v), { width: COLS[i].w - 10 }) + 10));
    if (y + h > LIMITE) { rellenar(LIMITE); cerrarTramo(); continuacion(); encabezadoTabla(); }
    valores.forEach((v, i) => fuente(false, 8.5).text(String(v), xs[i] + 5, y + 5, { width: COLS[i].w - 10, align: COLS[i].a }));
    y += h;
    doc.lineWidth(0.8).strokeColor(BORDE).moveTo(M, y).lineTo(X2, y).stroke();
  });
  // Filas vacías hasta el bloque de totales, para que la hoja quede cuadrada.
  let destino = LIMITE - altoInferior;
  if (y > destino) {
    rellenar(LIMITE);
    cerrarTramo();
    continuacion();
    destino = y;
  } else {
    rellenar(destino);
    cerrarTramo();
  }
  y = Math.max(y, destino) + 12;

  // ---------- Observaciones y totales ----------
  const yb = y;
  doc.rect(M, yb, anchoObs, altoCaja).fillAndStroke('#f8fafc', BORDE);
  fuente(true, 8, TEXTO).text('OBSERVACIONES / INFORMACIÓN ADICIONAL', M + 10, yb + 9, { width: anchoObs - 20, characterSpacing: 0.3 });
  fuente(false, 8.5, SUAVE).text(textoNotas, M + 10, doc.y + 5, { width: anchoObs - 20 });
  fuente(true, 8, TEXTO).text('SON:', M + 10, doc.y + 8);
  fuente(false, 8.5).text(letras, M + 10, doc.y + 3, { width: anchoObs - 20 });

  const tx = X2 - anchoTot;
  let fy = yb;
  doc.lineWidth(0.8);
  for (const [k, v] of filasTot) {
    doc.rect(tx, fy, 145, altoFilaTot).fillAndStroke(GRIS, BORDE);
    doc.rect(tx + 145, fy, anchoTot - 145, altoFilaTot).fillAndStroke('#ffffff', BORDE);
    fuente(true, 8.5).text(k, tx + 8, fy + 5, { width: 135 });
    fuente(false, 8.5).text(f2(v), tx + 150, fy + 5, { width: anchoTot - 158, align: 'right' });
    fy += altoFilaTot;
  }
  doc.rect(tx, fy, anchoTot, altoTotal).fill(AZUL);
  fuente(true, 11, '#ffffff').text('TOTAL A PAGAR', tx + 8, fy + 8, { width: 140 })
    .text(`$ ${f2(d.importeTotal)}`, tx + 145, fy + 8, { width: anchoTot - 153, align: 'right' });

  // ---------- Firmas ----------
  const yf = yb + altoCaja + 14 + 34;
  doc.lineWidth(1).strokeColor(SUAVE);
  doc.moveTo(M + 20, yf).lineTo(M + 230, yf).stroke();
  doc.moveTo(X2 - 230, yf).lineTo(X2 - 20, yf).stroke();
  fuente(true, 8.5).text('Firma Autorizada / Emisor', M + 20, yf + 6, { width: 210, align: 'center' })
    .text('Recibí Conforme / Cliente', X2 - 230, yf + 6, { width: 210, align: 'center' });

  // ---------- Pie de página y marca de agua en todas las hojas ----------
  const rango = doc.bufferedPageRange();
  for (let i = 0; i < rango.count; i++) {
    doc.switchToPage(rango.start + i);
    if (!autorizado) {
      doc.save().rotate(-35, { origin: [ANCHO_PAG / 2, ALTO_PAG / 2] }).opacity(0.13);
      fuente(true, 52, '#dc2626').text('SIN VALIDEZ TRIBUTARIA', 0, ALTO_PAG / 2 - 30, { width: ANCHO_PAG, align: 'center', lineBreak: false });
      doc.restore().opacity(1);
    }
    const yp = ALTO_PAG - 36;
    doc.lineWidth(0.8).strokeColor(BORDE).moveTo(M, yp).lineTo(X2, yp).stroke();
    fuente(false, 7.5, SUAVE).text('Representación Impresa de Documento Electrónico (RIDE)', M, yp + 6, { width: W / 2, lineBreak: false });
    fuente(false, 7.5, SUAVE).text(`Página ${i + 1} de ${rango.count}`, M + W / 2, yp + 6, { width: W / 2, align: 'right', lineBreak: false });
  }

  doc.end();
  return fin;
}

module.exports = { generarRide };
