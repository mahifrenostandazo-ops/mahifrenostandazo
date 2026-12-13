'use strict';
// Certificado .p12 autofirmado SOLO para pruebas automatizadas (no sirve ante el SRI).
const forge = require('node-forge');

let cache;
function p12DePrueba(password = 'clave-prueba') {
  if (cache) return cache;
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '0a1b2c3d4e';
  cert.validity.notBefore = new Date(Date.now() - 86400000);
  cert.validity.notAfter = new Date(Date.now() + 365 * 86400000);
  const attrs = [{ name: 'commonName', value: 'PRUEBAS ÑANDÚ & CIA' }, { name: 'countryName', value: 'EC' }, { shortName: 'O', value: 'Entidad de Pruebas' }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, { algorithm: '3des' });
  cache = { buffer: Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary'), password, cert };
  return cache;
}

const entradaFactura = (extra = {}) => ({
  comprador: { identificacion: '1710034065', razonSocial: 'Juan Pérez & Hijos <Taller>', direccion: 'Av. Quito 123', email: 'cliente@example.com' },
  items: [
    { codigo: '7701', descripcion: 'Pastillas de freno delanteras', cantidad: 2, precioUnitario: 18, descuento: 1.8, ivaCodigo: '4' },
    { codigo: 'SERV', descripcion: 'Servicio exento', cantidad: 1, precioUnitario: 10.555, descuento: 0, ivaCodigo: '0' },
  ],
  ...extra,
});

module.exports = { p12DePrueba, entradaFactura };
