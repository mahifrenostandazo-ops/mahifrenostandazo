'use strict';
// Convierte un valor en dólares a letras: 20.70 -> "VEINTE CON 70/100 DÓLARES".
const U = ['', 'UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE', 'DIEZ', 'ONCE', 'DOCE', 'TRECE',
  'CATORCE', 'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE', 'VEINTE', 'VEINTIUNO', 'VEINTIDÓS', 'VEINTITRÉS',
  'VEINTICUATRO', 'VEINTICINCO', 'VEINTISÉIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'];
const D = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
const C = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

function centenas(n) {
  if (n === 0) return '';
  if (n === 100) return 'CIEN';
  const r = n % 100;
  const decenas = r < 30 ? U[r] : D[Math.floor(r / 10)] + (r % 10 ? ` Y ${U[r % 10]}` : '');
  return [C[Math.floor(n / 100)], decenas].filter(Boolean).join(' ');
}

// "UNO" se acorta delante de MIL / MILLONES: VEINTIUNO MIL -> VEINTIÚN MIL.
const apocope = (s) => s.replace(/VEINTIUNO$/, 'VEINTIÚN').replace(/UNO$/, 'UN');

function entero(n) {
  if (n === 0) return 'CERO';
  const millones = Math.floor(n / 1e6);
  const miles = Math.floor((n % 1e6) / 1000);
  const resto = n % 1000;
  const p = [];
  if (millones) p.push(millones === 1 ? 'UN MILLÓN' : `${apocope(entero(millones))} MILLONES`);
  if (miles) p.push(miles === 1 ? 'MIL' : `${apocope(centenas(miles))} MIL`);
  if (resto) p.push(centenas(resto));
  return p.join(' ');
}

function numeroALetras(valor) {
  const centavos = Math.round(Math.abs(Number(valor) || 0) * 100);
  const e = Math.floor(centavos / 100);
  const c = String(centavos % 100).padStart(2, '0');
  return `${entero(e)} CON ${c}/100 DÓLARES`;
}

module.exports = { numeroALetras };
