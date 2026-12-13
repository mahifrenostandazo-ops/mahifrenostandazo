'use strict';
// Catálogos tomados de la Ficha Técnica de Comprobantes Electrónicos Esquema Offline v2.34 (SRI).

const URLS = {
  // Sección 7.2 de la ficha técnica.
  1: {
    recepcion: 'https://celcer.sri.gob.ec/comprobantes-electronicos-ws/RecepcionComprobantesOffline',
    autorizacion: 'https://celcer.sri.gob.ec/comprobantes-electronicos-ws/AutorizacionComprobantesOffline',
  },
  2: {
    recepcion: 'https://cel.sri.gob.ec/comprobantes-electronicos-ws/RecepcionComprobantesOffline',
    autorizacion: 'https://cel.sri.gob.ec/comprobantes-electronicos-ws/AutorizacionComprobantesOffline',
  },
};

// Tabla 3
const TIPO_COMPROBANTE = { FACTURA: '01', LIQUIDACION_COMPRA: '03', NOTA_CREDITO: '04', NOTA_DEBITO: '05', GUIA_REMISION: '06', RETENCION: '07' };
// Tabla 4
const AMBIENTE = { PRUEBAS: 1, PRODUCCION: 2 };
// Tabla 2 (offline: solo emisión normal)
const TIPO_EMISION_NORMAL = '1';
// Tabla 6
const TIPO_IDENTIFICACION = { RUC: '04', CEDULA: '05', PASAPORTE: '06', CONSUMIDOR_FINAL: '07', EXTERIOR: '08' };
const ID_CONSUMIDOR_FINAL = '9999999999999';
// Tabla 16
const IMPUESTO = { IVA: '2', ICE: '3', IRBPNR: '5' };
// Tabla 17: código -> { tarifa %, nombre }. "tarifa" null = no genera IVA.
const TARIFAS_IVA = {
  0: { tarifa: 0, nombre: 'IVA 0%' },
  2: { tarifa: 12, nombre: 'IVA 12%' },
  3: { tarifa: 14, nombre: 'IVA 14%' },
  4: { tarifa: 15, nombre: 'IVA 15%' },
  5: { tarifa: 5, nombre: 'IVA 5%' },
  6: { tarifa: 0, nombre: 'No objeto de IVA' },
  7: { tarifa: 0, nombre: 'Exento de IVA' },
  8: { tarifa: null, nombre: 'IVA diferenciado' },
  10: { tarifa: 13, nombre: 'IVA 13%' },
};
// Tarifas que el sistema permite usar en ventas normales (las demás requieren casos especiales).
const TARIFAS_IVA_PERMITIDAS = ['4', '0', '5', '6', '7'];
// Tabla 24
const FORMAS_PAGO = {
  '01': 'Sin utilización del sistema financiero',
  15: 'Compensación de deudas',
  16: 'Tarjeta de débito',
  17: 'Dinero electrónico',
  18: 'Tarjeta prepago',
  19: 'Tarjeta de crédito',
  20: 'Otros con utilización del sistema financiero',
  21: 'Endoso de títulos',
};

// Leyendas para contribuyentes RIMPE (ficha técnica, anexo de contribuyentes RIMPE).
const LEYENDA_RIMPE = {
  RIMPE_EMPRENDEDOR: 'CONTRIBUYENTE RÉGIMEN RIMPE',
  RIMPE_NEGOCIO_POPULAR: 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE',
};

module.exports = {
  URLS, TIPO_COMPROBANTE, AMBIENTE, TIPO_EMISION_NORMAL, TIPO_IDENTIFICACION, ID_CONSUMIDOR_FINAL,
  IMPUESTO, TARIFAS_IVA, TARIFAS_IVA_PERMITIDAS, FORMAS_PAGO, LEYENDA_RIMPE,
};
