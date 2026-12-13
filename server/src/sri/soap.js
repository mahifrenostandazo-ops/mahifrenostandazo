'use strict';
// Cliente de los web services offline del SRI (ficha técnica, sección 7).
const { XMLParser } = require('fast-xml-parser');
const { URLS } = require('./catalogos');
const config = require('../config');

const parser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: true, parseTagValue: false, trimValues: true, cdataPropName: false });
const lista = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

class ErrorConexionSri extends Error {}

async function llamar(url, cuerpo, fetchImpl = fetch) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), config.sri.timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: '' },
      body: cuerpo,
      signal: ctrl.signal,
    });
  } catch (e) {
    throw new ErrorConexionSri(`Sin conexión con el SRI: ${e.name === 'AbortError' ? 'tiempo de espera agotado' : e.message}`);
  } finally {
    clearTimeout(t);
  }
  const texto = await res.text();
  if (!res.ok && !texto.includes('Envelope')) throw new ErrorConexionSri(`El SRI respondió HTTP ${res.status}`);
  const obj = parser.parse(texto);
  const body = obj?.Envelope?.Body;
  if (!body) throw new ErrorConexionSri('Respuesta del SRI no reconocida');
  if (body.Fault) throw new ErrorConexionSri(`Error SOAP del SRI: ${body.Fault.faultstring || 'desconocido'}`);
  return body;
}

const mensajes = (m) => lista(m?.mensaje).map((x) => ({
  identificador: String(x.identificador ?? ''),
  mensaje: String(x.mensaje ?? ''),
  informacionAdicional: x.informacionAdicional ? String(x.informacionAdicional) : undefined,
  tipo: String(x.tipo ?? ''),
}));

/** validarComprobante: envía el XML firmado (base64). Devuelve { estado: RECIBIDA|DEVUELTA, mensajes }. */
async function enviarRecepcion(ambiente, xmlFirmado, fetchImpl) {
  const b64 = Buffer.from(xmlFirmado, 'utf8').toString('base64');
  const sobre = '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.recepcion">'
    + `<soapenv:Header/><soapenv:Body><ec:validarComprobante><xml>${b64}</xml></ec:validarComprobante></soapenv:Body></soapenv:Envelope>`;
  const body = await llamar(URLS[ambiente].recepcion, sobre, fetchImpl);
  const r = body.validarComprobanteResponse?.RespuestaRecepcionComprobante;
  if (!r?.estado) throw new ErrorConexionSri('Respuesta de recepción sin estado');
  const comp = lista(r.comprobantes?.comprobante)[0];
  return { estado: String(r.estado), mensajes: mensajes(comp?.mensajes) };
}

/**
 * autorizacionComprobante: consulta por clave de acceso.
 * Devuelve { estado: AUTORIZADO|NO AUTORIZADO|RECHAZADO|EN PROCESO|SIN_RESPUESTA, numeroAutorizacion, fechaAutorizacion, comprobante, mensajes }
 */
async function consultarAutorizacion(ambiente, claveAcceso, fetchImpl) {
  const sobre = '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.autorizacion">'
    + `<soapenv:Header/><soapenv:Body><ec:autorizacionComprobante><claveAccesoComprobante>${claveAcceso}</claveAccesoComprobante></ec:autorizacionComprobante></soapenv:Body></soapenv:Envelope>`;
  const body = await llamar(URLS[ambiente].autorizacion, sobre, fetchImpl);
  const r = body.autorizacionComprobanteResponse?.RespuestaAutorizacionComprobante;
  if (!r) throw new ErrorConexionSri('Respuesta de autorización no reconocida');
  const auts = lista(r.autorizaciones?.autorizacion);
  if (!auts.length) return { estado: 'SIN_RESPUESTA', mensajes: [] };
  // Si hay varias respuestas, prima la autorizada; si no, la más reciente (primera).
  const a = auts.find((x) => String(x.estado) === 'AUTORIZADO') || auts[0];
  return {
    estado: String(a.estado),
    numeroAutorizacion: a.numeroAutorizacion ? String(a.numeroAutorizacion) : undefined,
    fechaAutorizacion: a.fechaAutorizacion ? String(a.fechaAutorizacion) : undefined,
    comprobante: a.comprobante ? String(a.comprobante) : undefined,
    mensajes: mensajes(a.mensajes),
  };
}

module.exports = { enviarRecepcion, consultarAutorizacion, ErrorConexionSri };
