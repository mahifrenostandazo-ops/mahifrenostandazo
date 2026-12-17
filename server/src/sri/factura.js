'use strict';
// Cálculo, validación y XML de la factura electrónica (codDoc 01, versión 1.1.0).
const {
  TARIFAS_IVA, TARIFAS_IVA_PERMITIDAS, FORMAS_PAGO, TIPO_IDENTIFICACION, ID_CONSUMIDOR_FINAL, IMPUESTO, LEYENDA_RIMPE,
} = require('./catalogos');
const { tipoIdentificacion, validarIdentificacion } = require('./identificacion');

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const f2 = (n) => r2(n).toFixed(2);
// Cantidad y precio unitario admiten hasta 6 decimales en la versión 1.1.0.
// Se quitan hasta 4 ceros finales: siempre quedan entre 2 y 6 decimales.
const f6 = (n) => (Math.round(Number(n) * 1e6) / 1e6).toFixed(6).replace(/0{1,4}$/, '');

// Escape compatible con la canonicalización C14N (el XML generado ya queda canónico).
const escTexto = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;');
const escAtributo = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
  .replace(/\t/g, '&#x9;').replace(/\n/g, '&#xA;').replace(/\r/g, '&#xD;');
// Normaliza texto: sin saltos de línea ni espacios dobles, recortado al máximo permitido.
const limpio = (s, max = 300) => String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);

function el(tag, valor) {
  return `<${tag}>${escTexto(valor)}</${tag}>`;
}

/** Fecha dd/mm/aaaa en hora de Ecuador continental (UTC-5). */
function fechaEcuador(d = new Date()) {
  const ec = new Date(d.getTime() - 5 * 3600 * 1000);
  return `${String(ec.getUTCDate()).padStart(2, '0')}/${String(ec.getUTCMonth() + 1).padStart(2, '0')}/${ec.getUTCFullYear()}`;
}

/**
 * Valida y calcula la factura. Devuelve { errores: [] } o { datos } con todos los valores redondeados.
 * entrada = { comprador:{identificacion, razonSocial, direccion, email, telefono, tipoIdentificacion?},
 *             items:[{codigo, descripcion, cantidad, precioUnitario, descuento, ivaCodigo}],
 *             pagos:[{formaPago, total, plazo?, unidadTiempo?}], infoAdicional?:{nombre:valor} }
 */
function calcularFactura(entrada, { limiteConsumidorFinal = 50 } = {}) {
  const errores = [];
  const c = entrada?.comprador || {};
  let identificacion = limpio(c.identificacion, 20) || ID_CONSUMIDOR_FINAL;
  if (identificacion === '9999999999') identificacion = ID_CONSUMIDOR_FINAL;
  const tipoId = c.tipoIdentificacion || tipoIdentificacion(identificacion);
  const errId = validarIdentificacion(tipoId, identificacion);
  if (errId) errores.push(`Comprador: ${errId}`);
  const razon = tipoId === TIPO_IDENTIFICACION.CONSUMIDOR_FINAL ? 'CONSUMIDOR FINAL' : limpio(c.razonSocial);
  if (!razon) errores.push('Comprador: la razón social o nombre es obligatorio');
  const email = limpio(c.email, 300);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errores.push('Comprador: correo electrónico inválido');

  const items = Array.isArray(entrada?.items) ? entrada.items : [];
  if (!items.length) errores.push('La factura debe tener al menos un ítem');
  const detalles = items.map((it, i) => {
    const n = i + 1;
    const cantidad = Number(it.cantidad);
    const precio = Number(it.precioUnitario);
    const descuento = r2(it.descuento || 0);
    const codigoIva = String(it.ivaCodigo ?? '4');
    if (!limpio(it.descripcion)) errores.push(`Ítem ${n}: descripción obligatoria`);
    if (!(cantidad > 0)) errores.push(`Ítem ${n}: cantidad debe ser mayor a 0`);
    if (!(precio >= 0)) errores.push(`Ítem ${n}: precio inválido`);
    if (!TARIFAS_IVA_PERMITIDAS.includes(codigoIva)) errores.push(`Ítem ${n}: tarifa de IVA no permitida (${codigoIva})`);
    const bruto = r2(cantidad * precio);
    if (descuento < 0 || descuento > bruto) errores.push(`Ítem ${n}: descuento inválido`);
    const base = r2(bruto - descuento);
    const tarifa = TARIFAS_IVA[codigoIva]?.tarifa ?? 0;
    return {
      codigoPrincipal: limpio(it.codigo, 25) || String(n).padStart(3, '0'),
      descripcion: limpio(it.descripcion),
      cantidad, precioUnitario: precio, descuento,
      precioTotalSinImpuesto: base,
      impuesto: { codigo: IMPUESTO.IVA, codigoPorcentaje: codigoIva, tarifa, baseImponible: base, valor: r2(base * tarifa / 100) },
    };
  });

  // Totales agrupados por tarifa (totalConImpuestos).
  const grupos = {};
  for (const d of detalles) {
    const g = (grupos[d.impuesto.codigoPorcentaje] ||= { codigo: IMPUESTO.IVA, codigoPorcentaje: d.impuesto.codigoPorcentaje, tarifa: d.impuesto.tarifa, baseImponible: 0 });
    g.baseImponible = r2(g.baseImponible + d.precioTotalSinImpuesto);
  }
  const totalConImpuestos = Object.values(grupos).map((g) => ({ ...g, valor: r2(g.baseImponible * g.tarifa / 100) }));
  const totalSinImpuestos = r2(detalles.reduce((a, d) => a + d.precioTotalSinImpuesto, 0));
  const totalDescuento = r2(detalles.reduce((a, d) => a + d.descuento, 0));
  const totalIva = r2(totalConImpuestos.reduce((a, g) => a + g.valor, 0));
  const importeTotal = r2(totalSinImpuestos + totalIva);

  if (tipoId === TIPO_IDENTIFICACION.CONSUMIDOR_FINAL && importeTotal > limiteConsumidorFinal) {
    errores.push(`Las ventas a consumidor final no pueden superar USD ${limiteConsumidorFinal.toFixed(2)}: registra la cédula o RUC del cliente`);
  }

  let pagos = Array.isArray(entrada?.pagos) && entrada.pagos.length ? entrada.pagos : [{ formaPago: '01', total: importeTotal }];
  // Con una sola forma de pago sin valor, se asigna el total calculado por el servidor.
  pagos = pagos.map((p) => ({ formaPago: String(p.formaPago).padStart(2, '0'), total: p.total == null && pagos.length === 1 ? importeTotal : r2(p.total), plazo: p.plazo, unidadTiempo: p.unidadTiempo, ...(limpio(p.nombre, 40) ? { nombre: limpio(p.nombre, 40) } : {}) }));
  for (const p of pagos) if (!FORMAS_PAGO[p.formaPago] && !FORMAS_PAGO[Number(p.formaPago)]) errores.push(`Forma de pago inválida: ${p.formaPago}`);
  if (Math.abs(r2(pagos.reduce((a, p) => a + p.total, 0)) - importeTotal) > 0.001) errores.push('La suma de las formas de pago no coincide con el total');

  const infoAdicional = {};
  if (c.direccion && tipoId !== TIPO_IDENTIFICACION.CONSUMIDOR_FINAL) infoAdicional['Dirección'] = limpio(c.direccion);
  if (c.telefono) infoAdicional['Teléfono'] = limpio(c.telefono);
  if (email) infoAdicional['Email'] = email;
  for (const [k, v] of Object.entries(entrada?.infoAdicional || {})) if (limpio(v)) infoAdicional[limpio(k, 300)] = limpio(v);

  if (errores.length) return { errores };
  return {
    errores: [],
    datos: {
      comprador: { tipoIdentificacion: tipoId, identificacion, razonSocial: razon, direccion: limpio(c.direccion), email },
      detalles, totalConImpuestos, totalSinImpuestos, totalDescuento, totalIva, importeTotal, pagos, infoAdicional,
    },
  };
}

/**
 * Genera el XML (sin firmar) en forma canónica: sin espacios entre etiquetas y con
 * escapes C14N, de modo que el digest del nodo "comprobante" se calcula directamente.
 */
function xmlFactura({ emisor, establecimiento, ambiente, claveAcceso, secuencial, fechaEmision, datos }) {
  const x = [];
  x.push('<factura id="comprobante" version="1.1.0"><infoTributaria>');
  x.push(el('ambiente', ambiente), el('tipoEmision', '1'), el('razonSocial', limpio(emisor.razon_social)));
  const nombreComercial = limpio(establecimiento.nombre_comercial || emisor.nombre_comercial);
  if (nombreComercial) x.push(el('nombreComercial', nombreComercial));
  x.push(el('ruc', emisor.ruc), el('claveAcceso', claveAcceso), el('codDoc', '01'),
    el('estab', establecimiento.codigo), el('ptoEmi', establecimiento.ptoEmi), el('secuencial', secuencial),
    el('dirMatriz', limpio(emisor.dir_matriz)));
  if (emisor.agente_retencion) x.push(el('agenteRetencion', emisor.agente_retencion));
  if (LEYENDA_RIMPE[emisor.regimen]) x.push(el('contribuyenteRimpe', LEYENDA_RIMPE[emisor.regimen]));
  x.push('</infoTributaria><infoFactura>');
  x.push(el('fechaEmision', fechaEmision), el('dirEstablecimiento', limpio(establecimiento.direccion)));
  if (emisor.contribuyente_especial) x.push(el('contribuyenteEspecial', emisor.contribuyente_especial));
  x.push(el('obligadoContabilidad', emisor.obligado_contabilidad ? 'SI' : 'NO'));
  const c = datos.comprador;
  x.push(el('tipoIdentificacionComprador', c.tipoIdentificacion), el('razonSocialComprador', c.razonSocial),
    el('identificacionComprador', c.identificacion));
  if (c.direccion && c.tipoIdentificacion !== TIPO_IDENTIFICACION.CONSUMIDOR_FINAL) x.push(el('direccionComprador', c.direccion));
  x.push(el('totalSinImpuestos', f2(datos.totalSinImpuestos)), el('totalDescuento', f2(datos.totalDescuento)), '<totalConImpuestos>');
  for (const g of datos.totalConImpuestos) {
    x.push('<totalImpuesto>', el('codigo', g.codigo), el('codigoPorcentaje', g.codigoPorcentaje),
      el('baseImponible', f2(g.baseImponible)), el('valor', f2(g.valor)), '</totalImpuesto>');
  }
  x.push('</totalConImpuestos>', el('propina', '0.00'), el('importeTotal', f2(datos.importeTotal)), el('moneda', 'DOLAR'), '<pagos>');
  for (const p of datos.pagos) {
    x.push('<pago>', el('formaPago', p.formaPago), el('total', f2(p.total)));
    if (p.plazo) x.push(el('plazo', p.plazo), el('unidadTiempo', p.unidadTiempo || 'dias'));
    x.push('</pago>');
  }
  x.push('</pagos></infoFactura><detalles>');
  for (const d of datos.detalles) {
    x.push('<detalle>', el('codigoPrincipal', d.codigoPrincipal), el('descripcion', d.descripcion),
      el('cantidad', f6(d.cantidad)), el('precioUnitario', f6(d.precioUnitario)), el('descuento', f2(d.descuento)),
      el('precioTotalSinImpuesto', f2(d.precioTotalSinImpuesto)), '<impuestos><impuesto>',
      el('codigo', d.impuesto.codigo), el('codigoPorcentaje', d.impuesto.codigoPorcentaje), el('tarifa', f2(d.impuesto.tarifa)),
      el('baseImponible', f2(d.impuesto.baseImponible)), el('valor', f2(d.impuesto.valor)), '</impuesto></impuestos></detalle>');
  }
  x.push('</detalles>');
  const extra = Object.entries(datos.infoAdicional || {}).slice(0, 15);
  if (extra.length) {
    x.push('<infoAdicional>');
    for (const [k, v] of extra) x.push(`<campoAdicional nombre="${escAtributo(k)}">${escTexto(v)}</campoAdicional>`);
    x.push('</infoAdicional>');
  }
  x.push('</factura>');
  return x.join('');
}

module.exports = { calcularFactura, xmlFactura, fechaEcuador, r2, f2, f6, escTexto, escAtributo };
