'use strict';
const { TIPO_IDENTIFICACION, ID_CONSUMIDOR_FINAL } = require('./catalogos');

const provinciaValida = (p) => (p >= 1 && p <= 24) || p === 30;

/** Cédula ecuatoriana: 10 dígitos, provincia válida, tercer dígito < 6, dígito verificador módulo 10. */
function validarCedula(ci) {
  if (!/^\d{10}$/.test(ci)) return false;
  if (!provinciaValida(Number(ci.slice(0, 2)))) return false;
  if (Number(ci[2]) >= 6) return false;
  let suma = 0;
  for (let i = 0; i < 9; i++) {
    let v = Number(ci[i]) * (i % 2 === 0 ? 2 : 1);
    if (v > 9) v -= 9;
    suma += v;
  }
  const dv = (10 - (suma % 10)) % 10;
  return dv === Number(ci[9]);
}

/**
 * RUC: 13 dígitos, provincia válida y código de establecimiento distinto de 000.
 * Para personas naturales (tercer dígito 0-5) se verifica además la cédula.
 * Para sociedades (6 y 9) solo se valida la estructura: el SRI emite RUC que no siempre
 * cumplen el antiguo dígito verificador, y rechazarlos bloquearía ventas legítimas.
 */
function validarRuc(ruc) {
  if (!/^\d{13}$/.test(ruc)) return false;
  if (!provinciaValida(Number(ruc.slice(0, 2)))) return false;
  if (ruc.slice(10) === '000') return false;
  const t = Number(ruc[2]);
  if (t < 6) return validarCedula(ruc.slice(0, 10));
  return t === 6 || t === 9;
}

/** Deduce el tipo de identificación (tabla 6) a partir del número. */
function tipoIdentificacion(id) {
  const v = String(id || '').trim();
  if (!v || v === ID_CONSUMIDOR_FINAL || v === '9999999999') return TIPO_IDENTIFICACION.CONSUMIDOR_FINAL;
  if (/^\d{13}$/.test(v)) return TIPO_IDENTIFICACION.RUC;
  if (/^\d{10}$/.test(v)) return TIPO_IDENTIFICACION.CEDULA;
  return TIPO_IDENTIFICACION.PASAPORTE;
}

function validarIdentificacion(tipo, id) {
  switch (tipo) {
    case TIPO_IDENTIFICACION.RUC: return validarRuc(id) ? null : 'RUC inválido';
    case TIPO_IDENTIFICACION.CEDULA: return validarCedula(id) ? null : 'Cédula inválida';
    case TIPO_IDENTIFICACION.CONSUMIDOR_FINAL: return id === ID_CONSUMIDOR_FINAL ? null : 'Consumidor final debe usar 9999999999999';
    case TIPO_IDENTIFICACION.PASAPORTE:
    case TIPO_IDENTIFICACION.EXTERIOR: return /^[A-Za-z0-9-]{3,20}$/.test(id) ? null : 'Identificación inválida';
    default: return 'Tipo de identificación inválido';
  }
}

module.exports = { validarCedula, validarRuc, tipoIdentificacion, validarIdentificacion };
