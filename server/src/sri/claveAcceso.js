'use strict';
const crypto = require('crypto');

/** Dígito verificador módulo 11 con factor de chequeo ponderado 2..7 (ficha técnica, tabla 1). */
function modulo11(cadena) {
  let factor = 2;
  let suma = 0;
  for (let i = cadena.length - 1; i >= 0; i--) {
    suma += Number(cadena[i]) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const r = 11 - (suma % 11);
  if (r === 11) return 0;
  if (r === 10) return 1;
  return r;
}

/**
 * Clave de acceso de 49 dígitos:
 * fecha ddmmaaaa(8) + tipo comprobante(2) + RUC(13) + ambiente(1) + serie estab+ptoEmi(6)
 * + secuencial(9) + código numérico(8) + tipo emisión(1) + dígito verificador(1)
 */
function generarClaveAcceso({ fechaEmision, codDoc, ruc, ambiente, estab, ptoEmi, secuencial, codigoNumerico, tipoEmision = '1' }) {
  const fecha = fechaEmision.replace(/\//g, ''); // dd/mm/aaaa -> ddmmaaaa
  const codigo = codigoNumerico || String(crypto.randomInt(0, 1e8)).padStart(8, '0');
  const base = `${fecha}${codDoc}${ruc}${ambiente}${estab}${ptoEmi}${String(secuencial).padStart(9, '0')}${codigo}${tipoEmision}`;
  if (!/^\d{48}$/.test(base)) throw new Error('No se pudo formar la clave de acceso: datos con longitud incorrecta');
  return base + modulo11(base);
}

function claveValida(clave) {
  return /^\d{49}$/.test(clave) && modulo11(clave.slice(0, 48)) === Number(clave[48]);
}

module.exports = { modulo11, generarClaveAcceso, claveValida };
