'use strict';
// Documentos comerciales sin valor tributario (proforma y cotización) en hoja A4.
// Toman el documento guardado en el servidor y lo dibujan con el diseño común (a4.js).
const { generarA4, datosNegocio, logoPorDefecto, num, f2 } = require('./a4');
const { numeroALetras } = require('../sri/letras');
const { TARIFAS_IVA } = require('../sri/catalogos');
const { legalesEmisor, contactoTexto } = require('../sri/ride');

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const TIPOS = {
  proforma: {
    titulo: 'PROFORMA',
    color: '#0f766e',
    etiquetaNumero: 'N.° de Proforma:',
    observaciones: 'OBSERVACIONES / TÉRMINOS DE LA PROFORMA',
    leyenda: 'Este documento es de carácter informativo y no constituye una factura legal.',
    total: 'TOTAL PROFORMA',
    firmas: ['Elaborado por / Emisor', 'Aprobación / Cliente'],
    pie: 'Proforma: documento informativo sin validez tributaria',
    claveValidez: 'validezProforma',
    claveNotas: 'notasProforma',
  },
  cotizacion: {
    titulo: 'COTIZACIÓN',
    color: '#334155',
    etiquetaNumero: 'N.° de Cotización:',
    observaciones: 'OBSERVACIONES Y CONDICIONES DE LA OFERTA',
    leyenda: 'Los precios indicados están sujetos a la validez de la presente cotización.',
    total: 'TOTAL COTIZADO',
    firmas: ['Atentamente / Emisor', 'Aceptación / Cliente'],
    pie: 'Cotización comercial: documento informativo sin validez tributaria',
    claveValidez: 'validezCotizacion',
    claveNotas: 'notasCotizacion',
  },
};

function fechaCorta(f) {
  const d = new Date(f);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('es-EC', { timeZone: 'America/Guayaquil', day: '2-digit', month: '2-digit', year: 'numeric' });
}

function sumarDias(f, dias) {
  const d = new Date(f);
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + dias);
  return fechaCorta(d);
}

// Mismo cálculo que la pantalla de ventas: descuento e IVA por línea, IVA agrupado por tarifa.
function calcular(lineas, descuentoPct) {
  const disc = Math.min(100, Math.max(0, Number(descuentoPct) || 0));
  let sub = 0; let dsc = 0;
  const bases = {};
  const filas = lineas.map((l, i) => {
    const b = r2((Number(l.qty) || 0) * (Number(l.price) || 0));
    const d = r2(b * disc / 100);
    const cod = String(l.iva || '4');
    sub = r2(sub + b); dsc = r2(dsc + d);
    bases[cod] = r2((bases[cod] || 0) + b - d);
    return [String(i + 1), l.code || '', l.name || '', num(l.qty, 0), num(l.price), f2(d), f2(b - d)];
  });
  const ivas = Object.entries(bases).map(([cod, base]) => [cod, r2(base * (TARIFAS_IVA[cod]?.tarifa || 0) / 100)]);
  const iva = r2(ivas.reduce((a, [, v]) => a + v, 0));
  const base = r2(sub - dsc);
  return { filas, base, dsc, ivas, total: r2(base + iva) };
}

/**
 * @param {string} tipo 'proforma'
 * @param {object} d documento guardado en el estado de la aplicación
 * @param {object} cliente cliente del documento (puede faltar)
 * @param {object|null} emisor datos del contribuyente de la tabla emisor
 */
async function generarDocumentoComercial(tipo, d, cliente, emisor, opciones = {}) {
  const t = TIPOS[tipo];
  if (!t) throw new Error(`Tipo de documento desconocido: ${tipo}`);
  const negocio = opciones.negocio || await datosNegocio();
  const lineas = Array.isArray(d.lines) ? d.lines.slice(0, 1000) : [];
  const calc = calcular(lineas, d.disc);
  const dias = Math.max(1, Math.min(365, parseInt(negocio[t.claveValidez], 10) || 15));
  const cl = cliente || {};

  const totales = [['Subtotal sin Impuestos', calc.base], ['Total Descuento', calc.dsc]];
  const ivas = new Map(calc.ivas);
  if (!ivas.has('4')) ivas.set('4', 0);
  for (const [cod, v] of [...ivas].sort((a, b) => (TARIFAS_IVA[b[0]]?.tarifa ?? 0) - (TARIFAS_IVA[a[0]]?.tarifa ?? 0))) {
    if ((TARIFAS_IVA[cod]?.tarifa ?? 0) > 0) totales.push([TARIFAS_IVA[cod].nombre, v]);
  }

  const notas = [t.leyenda];
  if (d.obs) notas.push(String(d.obs).slice(0, 800));
  if (negocio[t.claveNotas]) notas.push(String(negocio[t.claveNotas]));
  if (d.user) notas.push(`Atendido por: ${d.user}`);

  const e = emisor?.razon_social ? emisor : null;
  return generarA4({
    color: t.color,
    titulo: t.titulo,
    tituloPdf: `${t.titulo[0]}${t.titulo.slice(1).toLowerCase()} ${d.num}`,
    continuacion: `${t.titulo} N.° ${d.num}`,
    logo: opciones.logo !== undefined ? opciones.logo : (negocio.logo || logoPorDefecto()),
    emisor: {
      nombre: e ? e.razon_social : (negocio.name || ''),
      comercial: e ? e.nombre_comercial : '',
      lineas: [['RUC:', e ? e.ruc : negocio.ruc], ['Dirección Matriz:', e ? e.dir_matriz : negocio.addr]],
      contacto: contactoTexto(negocio),
      legales: e ? legalesEmisor(e) : '',
    },
    filasDer: [
      [t.etiquetaNumero, d.num],
      ['Fecha de Emisión:', fechaCorta(d.date)],
      ['Válida Hasta:', sumarDias(d.date, dias)],
      ['Moneda:', 'USD $'],
    ],
    banda: null,
    cajas: tipo === 'cotizacion'
      ? [
        { titulo: 'SOLICITADO POR / CLIENTE', filas: [
          ['Nombre:', cl.name || d.clientName],
          ['RUC / C.I.:', cl.ci],
          ['Dirección:', cl.addr],
          ['Teléfono / Correo:', [cl.tel, cl.email].filter(Boolean).join('  |  ')],
          ...(d.contacto ? [['Solicitado por:', String(d.contacto).slice(0, 80)]] : []),
        ] },
        { titulo: 'CONDICIONES COMERCIALES', filas: [
          ['Forma de pago:', String(d.pay || 'Contado').slice(0, 60)],
          ['Tiempo de entrega:', String(d.entrega || 'Inmediata, según disponibilidad').slice(0, 60)],
          ['Validez de la oferta:', `${dias} ${dias === 1 ? 'día' : 'días'}`],
        ] },
      ]
      : [{ titulo: 'DATOS DEL CLIENTE', filas: [
        ['Nombre:', cl.name || d.clientName],
        ['RUC / C.I.:', cl.ci],
        ['Dirección:', cl.addr],
        ['Teléfono / Correo:', [cl.tel, cl.email].filter(Boolean).join('  |  ')],
      ] }],
    detalles: calc.filas,
    observaciones: { titulo: t.observaciones, texto: notas.join('\n') },
    letras: numeroALetras(calc.total),
    totales,
    total: { etiqueta: t.total, valor: calc.total },
    firmas: t.firmas,
    pie: t.pie,
    marcaAgua: d.status === 'anulada' ? 'ANULADA' : null,
  });
}

module.exports = { generarDocumentoComercial, calcular, TIPOS };
