'use strict';
// RIDE: Representación Impresa del Documento Electrónico (factura) en hoja A4.
// Usa el diseño común (pdf/a4.js) con los datos que exige el SRI: clave de acceso con
// código de barras, número y fecha de autorización, ambiente y tipo de emisión.
const bwipjs = require('bwip-js');
const { TARIFAS_IVA, FORMAS_PAGO } = require('./catalogos');
const { numeroALetras } = require('./letras');
const { generarA4, datosNegocio, logoPorDefecto, num, f2 } = require('../pdf/a4');

// Nombre que entiende el cliente para cada código de la tabla 24 que usa el sistema
// (facturas anteriores a este cambio no guardaban el nombre elegido por el vendedor).
const NOMBRE_PAGO = { '01': 'Efectivo', 16: 'Tarjeta de débito', 19: 'Tarjeta de crédito', 20: 'Transferencia' };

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

function legalesEmisor(e) {
  const l = [`Obligado a llevar contabilidad: ${e.obligado_contabilidad ? 'SI' : 'NO'}`];
  if (e.contribuyente_especial) l.push(`Contribuyente especial N.° ${e.contribuyente_especial}`);
  if (e.agente_retencion) l.push(`Agente de retención Resolución N.° ${e.agente_retencion}`);
  if (e.regimen === 'RIMPE_EMPRENDEDOR') l.push('CONTRIBUYENTE RÉGIMEN RIMPE');
  if (e.regimen === 'RIMPE_NEGOCIO_POPULAR') l.push('CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE');
  return l.join('   ·   ');
}

function contactoTexto(n) {
  return [n.telefono && `Teléfono: ${n.telefono}`, n.correo && `Correo: ${n.correo}`].filter(Boolean).join('   |   ');
}

async function generarRide(c, opciones = {}) {
  const d = JSON.parse(c.datos);
  const e = d.emisor;
  const negocio = opciones.contacto || await datosNegocio();
  const autorizado = c.estado === 'AUTORIZADO';
  const numero = `${c.estab}-${c.pto_emi}-${c.secuencial}`;
  const barcode = await bwipjs.toBuffer({ bcid: 'code128', text: c.clave_acceso, scale: 2, height: 9, includetext: false });
  const pagoCredito = (d.pagos || []).find((p) => p.plazo);
  const cp = d.comprador;
  const info = d.infoAdicional || {};
  const sucursal = d.establecimiento?.direccion;

  const formas = (d.pagos || []).map((p) => {
    const nombre = p.nombre || NOMBRE_PAGO[p.formaPago] || FORMAS_PAGO[p.formaPago] || FORMAS_PAGO[Number(p.formaPago)] || p.formaPago;
    return d.pagos.length > 1 ? `${nombre} ($${f2(p.total)})` : nombre;
  }).join('; ');
  const guia = Object.entries(info).find(([k]) => /gu[ií]a|orden/i.test(k));

  const mostrados = new Set(['Dirección', 'Teléfono', 'Email']);
  const notas = Object.entries(info).filter(([k]) => !mostrados.has(k) && !(guia && k === guia[0])).map(([k, v]) => `${k}: ${v}`);
  if (negocio.pie) notas.push(negocio.pie);

  const grupos = new Map();
  for (const g of d.totalConImpuestos || []) grupos.set(String(g.codigoPorcentaje), g);
  for (const cod of ['4', '0']) if (!grupos.has(cod)) grupos.set(cod, { codigoPorcentaje: cod, baseImponible: 0, valor: 0 });
  const orden = [...grupos.keys()].sort((a, b) => (TARIFAS_IVA[b]?.tarifa ?? 0) - (TARIFAS_IVA[a]?.tarifa ?? 0));
  const totales = [];
  for (const cod of orden) totales.push([`Subtotal ${TARIFAS_IVA[cod]?.nombre || cod}`, grupos.get(cod).baseImponible]);
  totales.push(['Subtotal sin Impuestos', d.totalSinImpuestos], ['Total Descuento', d.totalDescuento]);
  for (const cod of orden) {
    const g = grupos.get(cod);
    if ((TARIFAS_IVA[cod]?.tarifa ?? 0) > 0 && (g.valor > 0 || cod === '4')) totales.push([TARIFAS_IVA[cod].nombre, g.valor]);
  }

  return generarA4({
    color: '#1e3a8a',
    titulo: 'FACTURA',
    tituloPdf: `Factura ${numero}`,
    continuacion: `FACTURA N.° ${numero}`,
    logo: opciones.logo || negocio.logo || logoPorDefecto(),
    emisor: {
      nombre: e.razon_social,
      comercial: e.nombre_comercial,
      lineas: [['RUC:', e.ruc], ['Dirección Matriz:', e.dir_matriz], ['Dirección Sucursal:', sucursal && sucursal !== e.dir_matriz ? sucursal : '']],
      contacto: contactoTexto(negocio),
      legales: legalesEmisor(e),
    },
    filasDer: [
      ['N.° de Factura:', numero],
      ['Fecha de Emisión:', c.fecha_emision],
      ['Fecha de Vencimiento:', pagoCredito ? sumarPlazo(c.fecha_emision, pagoCredito.plazo, pagoCredito.unidadTiempo) : c.fecha_emision],
      ['Ambiente:', c.ambiente === 2 ? 'PRODUCCIÓN' : 'PRUEBAS'],
      ['Emisión:', 'NORMAL'],
      ['Fecha de Autorización:', autorizado ? fechaHora(c.fecha_autorizacion) : 'PENDIENTE'],
    ],
    banda: {
      etiqueta: autorizado ? 'N.° DE AUTORIZACIÓN / CLAVE DE ACCESO' : 'CLAVE DE ACCESO (PENDIENTE DE AUTORIZACIÓN)',
      texto: c.numero_autorizacion || c.clave_acceso,
      barcode,
    },
    cajas: [
      { titulo: 'DATOS DEL CLIENTE', filas: [
        ['Razón Social / Nombres:', cp.razonSocial],
        ['RUC / C.I.:', cp.identificacion],
        ['Dirección:', cp.direccion || info['Dirección']],
        ['Teléfono / Correo:', [info['Teléfono'], cp.email || info.Email].filter(Boolean).join('  |  ')],
      ] },
      { titulo: 'DETALLES DE LA TRANSACCIÓN', filas: [
        ['Forma de Pago:', formas],
        ['Guía de Remisión / Orden:', guia ? guia[1] : ''],
        ['Condición de Venta:', pagoCredito ? `Crédito (${pagoCredito.plazo} ${(pagoCredito.unidadTiempo || 'dias').replace('dias', 'días')})` : 'Contado'],
      ] },
    ],
    detalles: (d.detalles || []).map((it, n) => [String(n + 1), it.codigoPrincipal, it.descripcion, num(it.cantidad, 0), num(it.precioUnitario), f2(it.descuento), f2(it.precioTotalSinImpuesto)]),
    observaciones: { titulo: 'OBSERVACIONES / INFORMACIÓN ADICIONAL', texto: notas.join('\n') },
    letras: numeroALetras(d.importeTotal),
    totales,
    total: { etiqueta: 'TOTAL A PAGAR', valor: d.importeTotal },
    firmas: ['Firma Autorizada / Emisor', 'Recibí Conforme / Cliente'],
    pie: 'Representación Impresa de Documento Electrónico (RIDE)',
    marcaAgua: autorizado ? null : 'SIN VALIDEZ TRIBUTARIA',
  });
}

module.exports = { generarRide, legalesEmisor, contactoTexto };
