'use strict';
// Excel de ventas: historial cerrado por día, semana (lunes a domingo), mes y año,
// con el detalle de facturas y proformas. Se arma siempre desde los datos guardados,
// así ningún período se pierde aunque los contadores de Inicio vuelvan a cero.
const ExcelJS = require('exceljs');

const ZONA_MS = -5 * 3600 * 1000; // Ecuador continental (UTC-5, sin horario de verano)
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const dd = (n) => String(n).padStart(2, '0');

// Fecha local de Ecuador como objeto con año, mes, día (UTC usado como "reloj local").
function local(fecha) {
  const t = new Date(fecha).getTime();
  if (Number.isNaN(t)) return null;
  return new Date(t + ZONA_MS);
}
const textoFecha = (l) => `${dd(l.getUTCDate())}/${dd(l.getUTCMonth() + 1)}/${l.getUTCFullYear()}`;
const claveDia = (l) => `${l.getUTCFullYear()}-${dd(l.getUTCMonth() + 1)}-${dd(l.getUTCDate())}`;

function lunesDe(l) {
  const x = new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x;
}

function importes(d) {
  const total = r2(d.total);
  const iva = r2(d.tax);
  return { subtotal: r2(total - iva), descuento: r2(d.dsc), iva, total };
}

// Factura emitida en el ambiente de PRUEBAS del SRI (sin validez tributaria). El ambiente es el dígito 24
// de la clave de acceso (1 = pruebas, 2 = producción; ficha técnica, tabla 1).
function esPrueba(d) {
  if (!d || !d.fe) return false;
  if (d.fe.ambiente != null) return Number(d.fe.ambiente) === 1;
  return String(d.fe.clave || '').charAt(23) === '1';
}

// Agrupa los documentos (sin anulados ni facturas de prueba) por período.
function agrupar(docs, periodo) {
  const grupos = new Map();
  for (const d of docs) {
    if (d.status === 'anulada' || esPrueba(d)) continue;
    const l = local(d.date);
    if (!l) continue;
    let clave; let etiqueta; let orden;
    if (periodo === 'dia') { clave = claveDia(l); etiqueta = textoFecha(l); }
    else if (periodo === 'semana') {
      const lu = lunesDe(l); const dom = new Date(lu); dom.setUTCDate(dom.getUTCDate() + 6);
      clave = claveDia(lu); etiqueta = `${textoFecha(lu)} al ${textoFecha(dom)}`;
    } else if (periodo === 'mes') { clave = `${l.getUTCFullYear()}-${dd(l.getUTCMonth() + 1)}`; etiqueta = `${MESES[l.getUTCMonth()]} ${l.getUTCFullYear()}`; }
    else { clave = String(l.getUTCFullYear()); etiqueta = clave; }
    orden = clave;
    if (!grupos.has(clave)) grupos.set(clave, { etiqueta, orden, pf: 0, pfTotal: 0, fa: 0, faSub: 0, faIva: 0, faTotal: 0 });
    const g = grupos.get(clave);
    const m = importes(d);
    if (d.type === 'proforma') { g.pf++; g.pfTotal = r2(g.pfTotal + m.total); }
    else if (d.type === 'venta') { g.fa++; g.faSub = r2(g.faSub + m.subtotal); g.faIva = r2(g.faIva + m.iva); g.faTotal = r2(g.faTotal + m.total); }
  }
  return [...grupos.values()].sort((a, b) => (a.orden < b.orden ? 1 : -1)); // más reciente primero
}

const MONEDA = '"$"#,##0.00';
const AZUL = 'FF1E3A8A';
const VERDE = 'FF0F766E';

function estiloEncabezado(fila, color) {
  fila.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    c.border = { bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
  });
  fila.height = 30;
}

function hojaResumen(libro, nombre, titulo, filas) {
  const h = libro.addWorksheet(nombre, { views: [{ state: 'frozen', ySplit: 1 }] });
  h.columns = [
    { header: titulo, key: 'etiqueta', width: 28 },
    { header: 'N.° proformas', key: 'pf', width: 13 },
    { header: 'Total proformas', key: 'pfTotal', width: 17, style: { numFmt: MONEDA } },
    { header: 'N.° facturas', key: 'fa', width: 12 },
    { header: 'Subtotal facturas (sin IVA)', key: 'faSub', width: 18, style: { numFmt: MONEDA } },
    { header: 'IVA facturas', key: 'faIva', width: 14, style: { numFmt: MONEDA } },
    { header: 'Total ventas en facturas', key: 'faTotal', width: 18, style: { numFmt: MONEDA } },
  ];
  estiloEncabezado(h.getRow(1), AZUL);
  filas.forEach((f) => h.addRow(f));
  if (filas.length) {
    const fin = filas.length + 1;
    const t = h.addRow({ etiqueta: 'TOTAL' });
    for (const [col, k] of [['B', 'pf'], ['C', 'pfTotal'], ['D', 'fa'], ['E', 'faSub'], ['F', 'faIva'], ['G', 'faTotal']]) {
      t.getCell(k).value = { formula: `SUM(${col}2:${col}${fin})`, result: r2(filas.reduce((a, f) => a + f[k], 0)) };
    }
    t.font = { bold: true };
  } else {
    h.addRow({ etiqueta: 'Sin ventas registradas' });
  }
  h.autoFilter = { from: 'A1', to: 'G1' };
  return h;
}

function hojaDetalle(libro, nombre, docs, tipo, estadosSri) {
  const h = libro.addWorksheet(nombre, { views: [{ state: 'frozen', ySplit: 1 }] });
  const cols = [
    { header: 'Fecha', key: 'fecha', width: 12 },
    { header: 'Hora', key: 'hora', width: 8 },
    { header: 'Número', key: 'num', width: 20 },
    { header: 'Cliente', key: 'cliente', width: 34 },
  ];
  if (tipo === 'venta') cols.push({ header: 'Forma de pago', key: 'pago', width: 16 });
  cols.push(
    { header: 'Subtotal (sin IVA)', key: 'subtotal', width: 15, style: { numFmt: MONEDA } },
    { header: 'Descuento', key: 'descuento', width: 12, style: { numFmt: MONEDA } },
    { header: 'IVA', key: 'iva', width: 12, style: { numFmt: MONEDA } },
    { header: 'Total', key: 'total', width: 13, style: { numFmt: MONEDA } },
    { header: 'Estado', key: 'estado', width: 12 },
  );
  if (tipo === 'venta') cols.push({ header: 'Estado SRI', key: 'sri', width: 14 });
  cols.push({ header: 'Atendió', key: 'usuario', width: 16 });
  h.columns = cols;
  estiloEncabezado(h.getRow(1), tipo === 'venta' ? AZUL : VERDE);
  const lista = docs.filter((d) => d.type === tipo).sort((a, b) => (a.date < b.date ? 1 : -1));
  for (const d of lista) {
    const l = local(d.date);
    const fila = h.addRow({
      fecha: l ? textoFecha(l) : '', hora: l ? `${dd(l.getUTCHours())}:${dd(l.getUTCMinutes())}` : '',
      num: d.num, cliente: d.clientName, pago: d.pay, ...importes(d), estado: d.status || '',
      sri: d.fe ? (estadosSri.get(d.id) || d.fe.estado || '') + (esPrueba(d) ? ' (PRUEBAS)' : '') : 'Nota interna', usuario: d.user || '',
    });
    if (d.status === 'anulada') fila.font = { color: { argb: 'FFB91C1C' }, strike: true };
    else if (esPrueba(d)) fila.font = { color: { argb: 'FF94A3B8' }, italic: true };
  }
  if (!lista.length) h.addRow({ fecha: 'Sin registros' });
  h.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  return h;
}

/**
 * @param {Array} docs documentos del estado de la aplicación (ventas y proformas)
 * @param {Map} estadosSri id del documento -> estado actual en la tabla de comprobantes
 */
async function generarExcelVentas(docs, estadosSri = new Map(), { negocio = '' } = {}) {
  const libro = new ExcelJS.Workbook();
  libro.creator = negocio || 'Mahifrenos Tandazo';
  libro.created = new Date();
  const lista = (docs || []).filter((d) => d && (d.type === 'venta' || d.type === 'proforma'));
  hojaResumen(libro, 'Por día', 'Día', agrupar(lista, 'dia'));
  hojaResumen(libro, 'Por semana', 'Semana (lunes a domingo)', agrupar(lista, 'semana'));
  hojaResumen(libro, 'Por mes', 'Mes', agrupar(lista, 'mes'));
  hojaResumen(libro, 'Por año', 'Año', agrupar(lista, 'anio'));
  hojaDetalle(libro, 'Facturas', lista, 'venta', estadosSri);
  hojaDetalle(libro, 'Proformas', lista, 'proforma', estadosSri);
  const nota = libro.addWorksheet('Notas');
  nota.getColumn(1).width = 100;
  [
    'Excel de ventas generado el ' + textoFecha(local(new Date())) + '.',
    'Los resúmenes no incluyen documentos anulados; en las hojas de detalle aparecen tachados en rojo.',
    'Las facturas emitidas en el ambiente de PRUEBAS del SRI no tienen validez tributaria: no se suman en los resúmenes y en la hoja Facturas aparecen en gris con (PRUEBAS).',
    'La semana va de lunes a domingo. Las fechas están en hora de Ecuador (UTC-5).',
    'Las proformas convertidas en factura cuentan como proforma emitida y también como factura.',
    'Este archivo es un apoyo de control interno; no reemplaza los comprobantes autorizados por el SRI.',
  ].forEach((t) => nota.addRow([t]));
  return Buffer.from(await libro.xlsx.writeBuffer());
}

module.exports = { generarExcelVentas, agrupar, esPrueba };
