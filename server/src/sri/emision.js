'use strict';
// Orquestación: numeración, XML, firma, envío al SRI, autorización, reintentos y contingencia.
const { db } = require('../db');
const config = require('../config');
const { descifrar } = require('../secretos');
const { calcularFactura, xmlFactura, fechaEcuador } = require('./factura');
const { generarClaveAcceso } = require('./claveAcceso');
const { abrirP12, firmarXml } = require('./firma');
const { validarRuc } = require('./identificacion');
const soap = require('./soap');

let fetchImpl; // inyectable en pruebas
const setFetch = (f) => { fetchImpl = f; };
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

class ErrorNegocio extends Error {
  constructor(msg, detalles) { super(msg); this.detalles = detalles; this.status = 400; }
}

const PENDIENTES = ['FIRMADO', 'RECIBIDA', 'EN_PROCESO', 'ERROR_ENVIO'];

async function obtenerEmisor() {
  return db('emisor').where({ id: 1 }).first();
}

let certCache = { marca: null, valor: null };
async function certificadoActivo(emisor) {
  if (!emisor?.cert_p12_enc || !emisor?.cert_pass_enc) throw new ErrorNegocio('No hay certificado de firma electrónica configurado');
  const marca = emisor.cert_p12_enc.slice(0, 40) + String(emisor.updated_at);
  if (certCache.marca !== marca) {
    certCache = { marca, valor: abrirP12(descifrar(emisor.cert_p12_enc), descifrar(emisor.cert_pass_enc).toString('utf8')) };
  }
  const { cert } = certCache.valor;
  const ahora = new Date();
  if (ahora < cert.validity.notBefore || ahora > cert.validity.notAfter) throw new ErrorNegocio('El certificado de firma electrónica no está vigente');
  return certCache.valor;
}

function validarEmisor(e) {
  const faltan = [];
  if (!e || !validarRuc(e.ruc || '')) faltan.push('RUC válido');
  if (!e?.razon_social) faltan.push('razón social');
  if (!e?.dir_matriz) faltan.push('dirección matriz');
  if (faltan.length) throw new ErrorNegocio(`Completa la configuración del emisor: ${faltan.join(', ')}`);
}

async function registrarLog(comprobanteId, operacion, resultado, detalle) {
  await db('sri_log').insert({ comprobante_id: comprobanteId, operacion, resultado, detalle: typeof detalle === 'string' ? detalle : JSON.stringify(detalle) });
}

/** Emite una factura: valida, numera, firma, guarda y la envía al SRI. Idempotente por idempotencyKey. */
async function emitirFactura({ entrada, puntoEmisionId, idempotencyKey, refLocal, usuarioId, esperarRespuesta = true }) {
  if (idempotencyKey) {
    const previo = await db('comprobantes').where({ idempotency_key: idempotencyKey }).first();
    if (previo) return previo;
  }
  const emisor = await obtenerEmisor();
  validarEmisor(emisor);
  const certificado = await certificadoActivo(emisor);
  const { errores, datos } = calcularFactura(entrada, { limiteConsumidorFinal: config.sri.limiteConsumidorFinal });
  if (errores.length) throw new ErrorNegocio('La factura tiene datos inválidos', errores);

  const id = await db.transaction(async (trx) => {
    const punto = await trx('puntos_emision as p').join('establecimientos as e', 'e.id', 'p.establecimiento_id')
      .where('p.id', puntoEmisionId).andWhere('p.activo', true).andWhere('e.activo', true)
      .first('p.id', 'p.codigo as pto', 'e.codigo as estab', 'e.direccion', 'e.nombre_comercial');
    if (!punto) throw new ErrorNegocio('Punto de emisión no válido o inactivo');
    const filtro = { punto_emision_id: punto.id, cod_doc: '01', ambiente: emisor.ambiente };
    // Crea el contador si no existe (sin fallar si otra venta lo crea al mismo tiempo) y lo bloquea.
    await trx('secuenciales').insert({ ...filtro, siguiente: 1 }).onConflict(['punto_emision_id', 'cod_doc', 'ambiente']).ignore();
    const fila = await trx('secuenciales').where(filtro).forUpdate().first();
    const numero = Number(fila.siguiente);
    await trx('secuenciales').where(filtro).update({ siguiente: numero + 1 });

    const secuencial = String(numero).padStart(9, '0');
    const fechaEmision = fechaEcuador();
    const claveAcceso = generarClaveAcceso({ fechaEmision, codDoc: '01', ruc: emisor.ruc, ambiente: emisor.ambiente, estab: punto.estab, ptoEmi: punto.pto, secuencial });
    const establecimiento = { codigo: punto.estab, ptoEmi: punto.pto, direccion: punto.direccion, nombre_comercial: punto.nombre_comercial };
    const xml = xmlFactura({ emisor, establecimiento, ambiente: emisor.ambiente, claveAcceso, secuencial, fechaEmision, datos });
    const xmlFirmado = firmarXml(xml, certificado);
    const [row] = await trx('comprobantes').insert({
      cod_doc: '01', ambiente: emisor.ambiente, estab: punto.estab, pto_emi: punto.pto, secuencial, clave_acceso: claveAcceso, fecha_emision: fechaEmision,
      comprador_tipo_id: datos.comprador.tipoIdentificacion, comprador_id: datos.comprador.identificacion, comprador_razon: datos.comprador.razonSocial,
      comprador_email: datos.comprador.email || null, total_sin_impuestos: datos.totalSinImpuestos, total_descuento: datos.totalDescuento,
      total_iva: datos.totalIva, importe_total: datos.importeTotal,
      datos: JSON.stringify({ ...datos, establecimiento, emisor: { ruc: emisor.ruc, razon_social: emisor.razon_social, nombre_comercial: emisor.nombre_comercial, dir_matriz: emisor.dir_matriz, obligado_contabilidad: emisor.obligado_contabilidad, contribuyente_especial: emisor.contribuyente_especial, agente_retencion: emisor.agente_retencion, regimen: emisor.regimen } }),
      xml_firmado: xmlFirmado, estado: 'FIRMADO', idempotency_key: idempotencyKey || null, ref_local: refLocal || null, usuario_id: usuarioId || null,
      proximo_intento: new Date(),
    }).returning('id');
    return typeof row === 'object' ? row.id : row;
  });
  await registrarLog(id, 'emision', 'FIRMADO', 'Comprobante generado y firmado');
  if (esperarRespuesta) await procesar(id);
  return db('comprobantes').where({ id }).first();
}

/** Corrige un comprobante DEVUELTO/NO AUTORIZADO y lo reenvía con la misma clave y secuencial (ficha técnica 5.10). */
async function corregirYReenviar(id, entrada) {
  const c = await db('comprobantes').where({ id }).first();
  if (!c) throw new ErrorNegocio('Comprobante no encontrado');
  if (!['DEVUELTA', 'NO_AUTORIZADO'].includes(c.estado)) throw new ErrorNegocio('Solo se pueden corregir comprobantes devueltos o no autorizados');
  const emisor = await obtenerEmisor();
  validarEmisor(emisor);
  const certificado = await certificadoActivo(emisor);
  const previos = JSON.parse(c.datos);
  let datos = previos;
  if (entrada) {
    const r = calcularFactura(entrada, { limiteConsumidorFinal: config.sri.limiteConsumidorFinal });
    if (r.errores.length) throw new ErrorNegocio('La factura tiene datos inválidos', r.errores);
    datos = { ...r.datos, establecimiento: previos.establecimiento };
  }
  // Se usan los datos vigentes del emisor (por si el error era de configuración).
  const xml = xmlFactura({ emisor, establecimiento: previos.establecimiento, ambiente: c.ambiente, claveAcceso: c.clave_acceso, secuencial: c.secuencial, fechaEmision: c.fecha_emision, datos });
  await db('comprobantes').where({ id }).update({
    xml_firmado: firmarXml(xml, certificado), estado: 'FIRMADO', intentos: 0, proximo_intento: new Date(), mensajes: null,
    datos: JSON.stringify({ ...previos, ...datos }), comprador_tipo_id: datos.comprador.tipoIdentificacion, comprador_id: datos.comprador.identificacion,
    comprador_razon: datos.comprador.razonSocial, comprador_email: datos.comprador.email || null, total_sin_impuestos: datos.totalSinImpuestos,
    total_descuento: datos.totalDescuento, total_iva: datos.totalIva, importe_total: datos.importeTotal, updated_at: new Date(),
  });
  await registrarLog(id, 'emision', 'FIRMADO', 'Comprobante corregido y firmado nuevamente');
  await procesar(id);
  return db('comprobantes').where({ id }).first();
}

function xmlAutorizacion(a, ambiente) {
  const comp = a.comprobante || '';
  return '<?xml version="1.0" encoding="UTF-8"?>\n<autorizacion>'
    + `<estado>${a.estado}</estado><numeroAutorizacion>${a.numeroAutorizacion || ''}</numeroAutorizacion>`
    + `<fechaAutorizacion>${a.fechaAutorizacion || ''}</fechaAutorizacion><ambiente>${ambiente === 2 ? 'PRODUCCIÓN' : 'PRUEBAS'}</ambiente>`
    + `<comprobante><![CDATA[${comp.replace(/]]>/g, ']]]]><![CDATA[>')}]]></comprobante></autorizacion>`;
}

const enProceso = new Set();
let alAutorizar = async () => {}; // gancho (envío de correo), se configura en app.js
const onAutorizado = (fn) => { alAutorizar = fn; };

function siguienteIntento(intentos) {
  const min = Math.min(2 ** Math.max(0, intentos - 1), 60);
  return new Date(Date.now() + min * 60000);
}

/** Avanza el comprobante en el flujo del SRI según su estado actual. Nunca marca AUTORIZADO sin respuesta del SRI. */
async function procesar(id) {
  if (enProceso.has(id)) return;
  enProceso.add(id);
  try {
    let c = await db('comprobantes').where({ id }).first();
    if (!c || !PENDIENTES.includes(c.estado)) return;
    const upd = (cambios) => db('comprobantes').where({ id }).update({ ...cambios, updated_at: new Date() });
    try {
      if (['FIRMADO', 'ERROR_ENVIO'].includes(c.estado)) {
        const r = await soap.enviarRecepcion(c.ambiente, c.xml_firmado, fetchImpl);
        await registrarLog(id, 'recepcion', r.estado, r.mensajes);
        const ids = r.mensajes.map((m) => m.identificador);
        if (r.estado === 'DEVUELTA' && !ids.includes('43') && !ids.includes('70')) {
          // 43: clave ya registrada (fue recibida antes); 70: clave en procesamiento. En ambos casos se consulta autorización.
          await upd({ estado: 'DEVUELTA', mensajes: JSON.stringify(r.mensajes), proximo_intento: null });
          return;
        }
        await upd({ estado: 'RECIBIDA', mensajes: JSON.stringify(r.mensajes) });
        c = { ...c, estado: 'RECIBIDA' };
        await esperar(config.sri.esperaAutorizacionMs);
      }
      const a = await soap.consultarAutorizacion(c.ambiente, c.clave_acceso, fetchImpl);
      await registrarLog(id, 'autorizacion', a.estado, a.mensajes);
      if (a.estado === 'AUTORIZADO') {
        await upd({
          estado: 'AUTORIZADO', numero_autorizacion: a.numeroAutorizacion || c.clave_acceso, fecha_autorizacion: a.fechaAutorizacion || null,
          xml_autorizado: xmlAutorizacion(a, c.ambiente), mensajes: JSON.stringify(a.mensajes), proximo_intento: null,
        });
        alAutorizar(id).catch((e) => registrarLog(id, 'correo', 'ERROR', e.message));
      } else if (a.estado === 'NO AUTORIZADO' || a.estado === 'RECHAZADO') {
        await upd({ estado: 'NO_AUTORIZADO', mensajes: JSON.stringify(a.mensajes), proximo_intento: null });
      } else {
        const intentos = c.intentos + 1;
        await upd({ estado: 'EN_PROCESO', intentos, proximo_intento: siguienteIntento(intentos), mensajes: JSON.stringify(a.mensajes) });
      }
    } catch (e) {
      if (!(e instanceof soap.ErrorConexionSri)) throw e;
      const intentos = c.intentos + 1;
      await registrarLog(id, 'error', 'CONEXION', e.message);
      // Si ya estaba RECIBIDA se conserva: solo falta consultar la autorización.
      await upd({ estado: c.estado === 'FIRMADO' ? 'ERROR_ENVIO' : c.estado, intentos, proximo_intento: siguienteIntento(intentos), mensajes: JSON.stringify([{ tipo: 'CONEXION', mensaje: e.message }]) });
    }
  } finally {
    enProceso.delete(id);
  }
}

/** Contingencia: procesa los comprobantes pendientes cuyo reintento ya venció. */
async function procesarPendientes() {
  const lista = await db('comprobantes').whereIn('estado', PENDIENTES)
    .andWhere('intentos', '<', config.sri.maxIntentos)
    .andWhere((q) => q.whereNull('proximo_intento').orWhere('proximo_intento', '<=', new Date()))
    .orderBy('id').limit(50).select('id');
  for (const { id } of lista) {
    try { await procesar(id); } catch (e) { console.error('Error procesando comprobante', id, e.message); }
  }
  return lista.length;
}

let timer;
function iniciarWorker() {
  if (timer) return;
  timer = setInterval(() => procesarPendientes().catch((e) => console.error('Worker SRI:', e.message)), config.sri.workerIntervalMs);
  timer.unref();
}

module.exports = {
  emitirFactura, corregirYReenviar, procesar, procesarPendientes, iniciarWorker, obtenerEmisor, certificadoActivo, onAutorizado, setFetch, ErrorNegocio, PENDIENTES,
};
