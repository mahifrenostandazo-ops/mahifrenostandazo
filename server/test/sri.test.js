'use strict';
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SignedXml } = require('xml-crypto');
const { DOMParser } = require('@xmldom/xmldom');
const { modulo11, generarClaveAcceso, claveValida } = require('../src/sri/claveAcceso');
const { validarCedula, validarRuc, tipoIdentificacion } = require('../src/sri/identificacion');
const { calcularFactura, xmlFactura } = require('../src/sri/factura');
const { abrirP12, firmarXml } = require('../src/sri/firma');
const { p12DePrueba, entradaFactura } = require('./helpers');

test('módulo 11: ejemplo de la ficha técnica (41261533 -> 6)', () => {
  assert.equal(modulo11('41261533'), 6);
});

test('clave de acceso: ejemplos de la ficha técnica son válidos', () => {
  assert.ok(claveValida('0503201201176001321000110010030009900641234567814'));
  assert.ok(claveValida('1702201205176001321000110010030001000011234567816'));
});

test('clave de acceso generada tiene 49 dígitos, estructura y verificador correctos', () => {
  const c = generarClaveAcceso({ fechaEmision: '12/12/2026', codDoc: '01', ruc: '1710034065001', ambiente: 1, estab: '001', ptoEmi: '002', secuencial: 15, codigoNumerico: '12345678' });
  assert.equal(c.length, 49);
  assert.equal(c.slice(0, 8), '12122026');
  assert.equal(c.slice(8, 10), '01');
  assert.equal(c.slice(10, 23), '1710034065001');
  assert.equal(c[23], '1');
  assert.equal(c.slice(24, 30), '001002');
  assert.equal(c.slice(30, 39), '000000015');
  assert.equal(c.slice(39, 47), '12345678');
  assert.equal(c[47], '1');
  assert.ok(claveValida(c));
});

test('validación de cédula y RUC', () => {
  assert.ok(validarCedula('1710034065'));
  assert.ok(!validarCedula('1710034064'));
  assert.ok(!validarCedula('9912345678'));
  assert.ok(validarRuc('1710034065001'));
  assert.ok(validarRuc('1760013210001')); // RUC del SRI (sociedad pública)
  assert.ok(!validarRuc('1710034065000'));
  assert.equal(tipoIdentificacion(''), '07');
  assert.equal(tipoIdentificacion('1760013210001'), '04');
  assert.equal(tipoIdentificacion('1710034065'), '05');
});

test('cálculo de factura: subtotales, IVA 15%, 0% y total', () => {
  const { errores, datos } = calcularFactura(entradaFactura());
  assert.deepEqual(errores, []);
  // 2 x 18 = 36 - 1.80 = 34.20 (15%) ; 10.555 -> 10.56 (0%)
  assert.equal(datos.totalSinImpuestos, 44.76);
  assert.equal(datos.totalDescuento, 1.8);
  const g15 = datos.totalConImpuestos.find((g) => g.codigoPorcentaje === '4');
  assert.equal(g15.baseImponible, 34.2);
  assert.equal(g15.valor, 5.13);
  assert.equal(datos.importeTotal, 49.89);
  assert.equal(datos.comprador.tipoIdentificacion, '05');
});

test('consumidor final no puede superar el límite vigente', () => {
  const e = entradaFactura({ comprador: {} });
  e.items[0].cantidad = 10;
  const r = calcularFactura(e, { limiteConsumidorFinal: 50 });
  assert.match(r.errores.join(' '), /consumidor final/);
});

test('rechaza datos inválidos', () => {
  const r = calcularFactura({ comprador: { identificacion: '1234567890', razonSocial: 'X' }, items: [{ descripcion: '', cantidad: 0, precioUnitario: -1, ivaCodigo: '99' }] });
  assert.ok(r.errores.length >= 4);
});

function facturaFirmada() {
  const { datos } = calcularFactura(entradaFactura());
  const emisor = { ruc: '1710034065001', razon_social: 'MAHIFRENOS TANDAZO', nombre_comercial: 'Mahifrenos', dir_matriz: 'Guayaquil', obligado_contabilidad: false, regimen: 'GENERAL' };
  const clave = generarClaveAcceso({ fechaEmision: '12/12/2026', codDoc: '01', ruc: emisor.ruc, ambiente: 1, estab: '001', ptoEmi: '001', secuencial: 1 });
  const xml = xmlFactura({ emisor, establecimiento: { codigo: '001', ptoEmi: '001', direccion: 'Av. Domingo Comín' }, ambiente: 1, claveAcceso: clave, secuencial: '000000001', fechaEmision: '12/12/2026', datos });
  const { buffer, password } = p12DePrueba();
  return { xml, firmado: firmarXml(xml, abrirP12(buffer, password)) };
}

test('XML de factura: estructura en el orden del esquema 1.1.0', () => {
  const { xml } = facturaFirmada();
  const orden = ['<infoTributaria>', '<ambiente>', '<tipoEmision>', '<razonSocial>', '<ruc>', '<claveAcceso>', '<codDoc>', '<estab>', '<ptoEmi>', '<secuencial>', '<dirMatriz>',
    '<infoFactura>', '<fechaEmision>', '<obligadoContabilidad>', '<tipoIdentificacionComprador>', '<razonSocialComprador>', '<identificacionComprador>',
    '<totalSinImpuestos>', '<totalDescuento>', '<totalConImpuestos>', '<propina>', '<importeTotal>', '<moneda>', '<pagos>', '<detalles>', '<infoAdicional>'];
  let pos = -1;
  for (const t of orden) { const p = xml.indexOf(t); assert.ok(p > pos, `orden incorrecto en ${t}`); pos = p; }
  assert.match(xml, /Juan Pérez &amp; Hijos &lt;Taller&gt;/);
  assert.match(xml, /<cantidad>2.00<\/cantidad><precioUnitario>18.00<\/precioUnitario>/);
  assert.match(xml, /<precioUnitario>10.555<\/precioUnitario>/);
});

test('firma XAdES-BES verificable de forma independiente (xml-crypto, C14N)', () => {
  const { firmado } = facturaFirmada();
  assert.ok(firmado.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  const doc = new DOMParser().parseFromString(firmado, 'text/xml');
  const sigNode = doc.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'Signature')[0];
  const { cert } = p12DePrueba();
  const pem = require('node-forge').pki.certificateToPem(cert);
  const sig = new SignedXml({ publicCert: pem, getCertFromKeyInfo: () => null });
  sig.loadSignature(sigNode);
  const ok = sig.checkSignature(firmado);
  assert.ok(ok, 'La firma o algún digest no verifica');
  assert.equal(sig.getReferences().length, 3);
});

test('firma: con dos llaves (como el .p12 del Banco Central) elige la de firma', () => {
  const forge = require('node-forge');
  const { elegirParFirma } = require('../src/sri/firma');
  const par = (usos) => {
    const k = forge.pki.rsa.generateKeyPair(512);
    const c = forge.pki.createCertificate();
    c.publicKey = k.publicKey;
    c.setExtensions([{ name: 'keyUsage', ...usos }]);
    return { k, c };
  };
  const cifrado = par({ keyEncipherment: true, dataEncipherment: true });
  const firma = par({ digitalSignature: true, nonRepudiation: true });
  const keys = [{ key: cifrado.k.privateKey, nombre: 'Decryption Key' }, { key: firma.k.privateKey, nombre: 'Signing Key' }];
  const certs = [{ cert: cifrado.c, nombre: '' }, { cert: firma.c, nombre: '' }];
  assert.equal(elegirParFirma(keys, certs).cert, firma.c);
  // Aunque no tengan nombres, decide por el uso de la llave.
  assert.equal(elegirParFirma(keys.map((x) => ({ ...x, nombre: '' })), certs).cert, firma.c);
});

test('firma: contraseña incorrecta da error claro', () => {
  const { buffer } = p12DePrueba();
  assert.throws(() => abrirP12(buffer, 'mala'), /contraseña incorrecta/);
});

test('letras: total de la factura en palabras', () => {
  const { numeroALetras } = require('../src/sri/letras');
  assert.equal(numeroALetras(20.7), 'VEINTE CON 70/100 DÓLARES');
  assert.equal(numeroALetras(100), 'CIEN CON 00/100 DÓLARES');
  assert.equal(numeroALetras(1521.05), 'MIL QUINIENTOS VEINTIUNO CON 05/100 DÓLARES');
  assert.equal(numeroALetras(21000), 'VEINTIÚN MIL CON 00/100 DÓLARES');
  assert.equal(numeroALetras(2345678.99), 'DOS MILLONES TRESCIENTOS CUARENTA Y CINCO MIL SEISCIENTOS SETENTA Y OCHO CON 99/100 DÓLARES');
});

test('RIDE A4: una hoja con pocos productos y varias hojas con muchos', async () => {
  const { generarRide } = require('../src/sri/ride');
  const base = calcularFactura(entradaFactura()).datos;
  const emisor = { ruc: '1790012345001', razon_social: 'EMPRESA DE PRUEBA', dir_matriz: 'Quito', obligado_contabilidad: false, regimen: 'GENERAL' };
  const comp = (datos) => ({ datos: JSON.stringify({ ...datos, emisor, establecimiento: { direccion: 'Quito' } }), estab: '001', pto_emi: '001', secuencial: '000000001',
    clave_acceso: '1'.repeat(49), fecha_emision: '01/01/2026', ambiente: 1, estado: 'AUTORIZADO', numero_autorizacion: '1'.repeat(49), fecha_autorizacion: '2026-01-01T10:00:00-05:00' });
  const paginas = (pdf) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
  const opciones = { contacto: {}, logo: null };
  const corto = await generarRide(comp(base), opciones);
  assert.equal(corto.subarray(0, 4).toString(), '%PDF');
  assert.equal(paginas(corto), 1);
  const muchos = { ...base, detalles: Array.from({ length: 60 }, (_, i) => ({ ...base.detalles[0], descripcion: `Producto ${i} con una descripción bastante larga que ocupa varias líneas en la tabla del detalle` })) };
  assert.ok(paginas(await generarRide(comp(muchos), opciones)) >= 3);
});

test('proforma A4: totales como la pantalla de ventas y varias hojas si hay muchos productos', async () => {
  const { generarDocumentoComercial, calcular } = require('../src/pdf/comercial');
  const lineas = [{ code: 'A1', name: 'Pastillas', qty: 2, price: 10, iva: '4' }, { code: 'B2', name: 'Libro', qty: 1, price: 5, iva: '0' }];
  const c = calcular(lineas, 10);
  assert.equal(c.base, 22.5); // (20 + 5) - 10 %
  assert.equal(c.dsc, 2.5);
  assert.equal(c.total, 25.2); // 22.5 + IVA 15 % de 18
  const paginas = (pdf) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
  const doc = { id: 'x', num: 'PF-0001', date: '2026-12-16T15:00:00.000Z', lines: lineas, disc: 10, user: 'Admin', status: 'activa' };
  const opciones = { negocio: { name: 'Negocio', ruc: '1790012345001' }, logo: null };
  const pdf = await generarDocumentoComercial('proforma', doc, { name: 'Cliente', ci: '0102030405' }, null, opciones);
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
  assert.equal(paginas(pdf), 1);
  const muchos = { ...doc, lines: Array.from({ length: 70 }, (_, i) => ({ code: `C${i}`, name: `Producto ${i}`, qty: 1, price: 1, iva: '4' })) };
  assert.ok(paginas(await generarDocumentoComercial('proforma', muchos, null, null, opciones)) >= 2);
});

test('Excel de ventas: cierra por día, semana, mes y año y excluye anuladas', async () => {
  const ExcelJS = require('exceljs');
  const { generarExcelVentas, agrupar } = require('../src/reportes/excelVentas');
  // Fechas en UTC; Ecuador es UTC-5. 2026-12-14 es lunes.
  const docs = [
    { id: '1', type: 'venta', num: 'F1', date: '2026-12-14T15:00:00Z', total: 11.5, tax: 1.5, dsc: 0, status: 'activa' },
    { id: '2', type: 'venta', num: 'F2', date: '2026-12-15T02:00:00Z', total: 23, tax: 3, dsc: 0, status: 'activa' }, // 14/12 21:00 en Ecuador
    { id: '3', type: 'venta', num: 'F3', date: '2026-12-13T15:00:00Z', total: 5, tax: 0, dsc: 0, status: 'activa' }, // domingo: semana anterior
    { id: '4', type: 'venta', num: 'F4', date: '2026-12-14T16:00:00Z', total: 99, tax: 0, dsc: 0, status: 'anulada' },
    { id: '5', type: 'proforma', num: 'PF-1', date: '2026-11-30T15:00:00Z', total: 40, tax: 0, dsc: 0, status: 'activa' },
  ];
  const dia = agrupar(docs, 'dia');
  assert.deepEqual(dia.map((g) => [g.etiqueta, g.fa, g.faTotal]), [['14/12/2026', 2, 34.5], ['13/12/2026', 1, 5], ['30/11/2026', 0, 0]]);
  const semana = agrupar(docs, 'semana');
  assert.equal(semana[0].etiqueta, '14/12/2026 al 20/12/2026');
  assert.equal(semana[0].faTotal, 34.5);
  assert.equal(semana[1].etiqueta, '07/12/2026 al 13/12/2026');
  const mes = agrupar(docs, 'mes');
  assert.deepEqual(mes.map((g) => [g.etiqueta, g.faTotal, g.pfTotal]), [['Diciembre 2026', 39.5, 0], ['Noviembre 2026', 0, 40]]);
  assert.equal(agrupar(docs, 'anio')[0].faSub, 35);
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(await generarExcelVentas(docs));
  assert.deepEqual(libro.worksheets.map((h) => h.name), ['Por día', 'Por semana', 'Por mes', 'Por año', 'Facturas', 'Proformas', 'Notas']);
  assert.equal(libro.getWorksheet('Facturas').rowCount, 5);
});

test('cotización A4: condiciones comerciales, numeración COT y una fila por producto', async () => {
  const { generarDocumentoComercial } = require('../src/pdf/comercial');
  const paginas = (pdf) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
  const opciones = { negocio: { name: 'Negocio', ruc: '1790012345001', validezCotizacion: '30' }, logo: null };
  const doc = { id: 'c', num: 'COT-000001', date: '2026-12-16T15:00:00.000Z', disc: 0, status: 'activa', pay: 'Transferencia', entrega: '3 días', contacto: 'Jefe de compras', obs: 'Garantía 6 meses',
    lines: [{ code: 'A1', name: 'Pastillas', qty: 2, price: 10, iva: '4' }] };
  const pdf = await generarDocumentoComercial('cotizacion', doc, { name: 'Cliente', ci: '0102030405' }, null, opciones);
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
  assert.equal(paginas(pdf), 1);
  const muchos = { ...doc, lines: Array.from({ length: 70 }, (_, i) => ({ code: `C${i}`, name: `Producto ${i}`, qty: 1, price: 1, iva: '4' })) };
  assert.ok(paginas(await generarDocumentoComercial('cotizacion', muchos, null, null, opciones)) >= 2);
});

test('Excel de ventas: las facturas del ambiente de pruebas no se suman', () => {
  const { agrupar, esPrueba } = require('../src/reportes/excelVentas');
  const base = { fechaEmision: '16/12/2026', codDoc: '01', ruc: '1790012345001', estab: '001', ptoEmi: '001', secuencial: 1 };
  const clavePruebas = generarClaveAcceso({ ...base, ambiente: 1 });
  const claveProduccion = generarClaveAcceso({ ...base, ambiente: 2 });
  assert.equal(clavePruebas.charAt(23), '1');
  assert.equal(claveProduccion.charAt(23), '2');
  const fecha = '2026-12-16T15:00:00.000Z';
  const docs = [
    { type: 'venta', status: 'activa', date: fecha, total: 20.7, dsc: 0, tax: 2.7, fe: { clave: clavePruebas } },
    { type: 'venta', status: 'activa', date: fecha, total: 11.5, dsc: 0, tax: 1.5, fe: { clave: claveProduccion } },
    { type: 'venta', status: 'activa', date: fecha, total: 5, dsc: 0, tax: 0, fe: { clave: claveProduccion, ambiente: 1 } },
    { type: 'venta', status: 'activa', date: fecha, total: 3, dsc: 0, tax: 0 },
  ];
  assert.deepEqual(docs.map(esPrueba), [true, false, true, false]);
  const [dia] = agrupar(docs, 'dia');
  assert.equal(dia.fa, 2);
  assert.equal(dia.faTotal, 14.5);
});
