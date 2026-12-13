'use strict';
// Firma XAdES-BES enveloped (ficha técnica SRI, sección 6 y anexo 14):
// RSA-SHA1, digest SHA1, canonicalización C14N 20010315, UTF-8, KeyInfo con el certificado.
const forge = require('node-forge');
const crypto = require('crypto');
const { escTexto } = require('./factura');

const NS_DS = 'http://www.w3.org/2000/09/xmldsig#';
const NS_ETSI = 'http://uri.etsi.org/01903/v1.3.2#';
const NS_DECL = `xmlns:ds="${NS_DS}" xmlns:etsi="${NS_ETSI}"`;
const ALG_SHA1 = 'http://www.w3.org/2000/09/xmldsig#sha1';

const sha1b64 = (str) => crypto.createHash('sha1').update(str, 'utf8').digest('base64');
const b64 = (bytes) => forge.util.encode64(bytes);

/** Abre el .p12 y devuelve la llave privada y el certificado que le corresponde. */
function abrirP12(p12Buffer, password) {
  let p12;
  try {
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(p12Buffer.toString('binary')));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, password);
  } catch {
    throw new Error('No se pudo abrir el certificado: archivo inválido o contraseña incorrecta');
  }
  const nombre = (b) => b.attributes?.friendlyName?.[0] || '';
  const keys = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || []),
  ].filter((b) => b.key).map((b) => ({ key: b.key, nombre: nombre(b) }));
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || []).filter((b) => b.cert).map((b) => ({ cert: b.cert, nombre: nombre(b) }));
  return elegirParFirma(keys, certs);
}

/**
 * Empareja llave y certificado por el módulo RSA y elige el par de FIRMA.
 * Los .p12 del Banco Central del Ecuador traen dos pares: "Decryption Key" (cifrado)
 * y "Signing Key" (firma). El SRI exige la firma hecha con el certificado de firma.
 */
function elegirParFirma(keys, certs) {
  const pares = [];
  for (const k of keys) {
    const c = certs.find((x) => x.cert.publicKey?.n && x.cert.publicKey.n.equals(k.key.n));
    if (!c) continue;
    const uso = c.cert.getExtension?.('keyUsage') || null;
    let puntaje = 0;
    if (/sign/i.test(k.nombre) || /sign/i.test(c.nombre)) puntaje += 4;
    if (/decrypt|encrypt|cifra/i.test(k.nombre) || /decrypt|encrypt|cifra/i.test(c.nombre)) puntaje -= 4;
    if (uso?.nonRepudiation) puntaje += 2;
    if (uso?.digitalSignature) puntaje += 1;
    if (uso && !uso.digitalSignature && !uso.nonRepudiation) puntaje -= 2;
    pares.push({ key: k.key, cert: c.cert, puntaje });
  }
  if (!pares.length) throw new Error('El certificado no contiene una llave privada con su certificado correspondiente');
  pares.sort((a, b) => b.puntaje - a.puntaje);
  return { key: pares[0].key, cert: pares[0].cert };
}

function infoCertificado(cert) {
  const attr = (list, short) => list.attributes.find((a) => a.shortName === short)?.value || '';
  return {
    titular: attr(cert.subject, 'CN'),
    emisor: attr(cert.issuer, 'CN') || attr(cert.issuer, 'O'),
    serie: cert.serialNumber,
    validoDesde: cert.validity.notBefore.toISOString(),
    validoHasta: cert.validity.notAfter.toISOString(),
  };
}

function nombreEmisor(cert) {
  return [...cert.issuer.attributes].reverse()
    .map((a) => `${a.shortName || a.name || a.type}=${a.value}`).join(',');
}

/** Hora local de Ecuador con offset, p. ej. 2026-12-12T10:15:00-05:00 */
function horaFirma(d = new Date()) {
  const ec = new Date(d.getTime() - 5 * 3600 * 1000);
  return ec.toISOString().slice(0, 19) + '-05:00';
}

/**
 * Firma el XML del comprobante. `xmlComprobante` es el elemento raíz en forma canónica
 * (tal como lo produce xmlFactura), sin declaración XML.
 */
function firmarXml(xmlComprobante, { key, cert }, { fecha = new Date() } = {}) {
  const raiz = xmlComprobante.match(/^<(\w+) /)?.[1];
  if (!raiz || !xmlComprobante.endsWith(`</${raiz}>`)) throw new Error('XML de comprobante inválido para firmar');
  const n = () => crypto.randomInt(100000, 999999);
  const sigId = `Signature${n()}`;
  const spId = `${sigId}-SignedProperties${n()}`;
  const refId = `Reference-ID-${n()}`;
  const certId = `Certificate${n()}`;

  const certDer = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  const certB64 = b64(certDer);
  const certDigest = crypto.createHash('sha1').update(Buffer.from(certDer, 'binary')).digest('base64');
  const serial = BigInt('0x' + cert.serialNumber).toString(10);
  const hexPar = (bi) => { const h = bi.toString(16); return h.length % 2 ? '0' + h : h; };
  const modulus = b64(forge.util.hexToBytes(hexPar(cert.publicKey.n)));
  const exponent = b64(forge.util.hexToBytes(hexPar(cert.publicKey.e)));
  const n0 = n();

  // 1. Digest del comprobante (transformación enveloped: el documento sin la firma).
  const digestComprobante = sha1b64(xmlComprobante);

  // 2. SignedProperties
  const signedProps = (ns) => `<etsi:SignedProperties${ns}Id="${spId}"><etsi:SignedSignatureProperties>`
    + `<etsi:SigningTime>${horaFirma(fecha)}</etsi:SigningTime><etsi:SigningCertificate><etsi:Cert><etsi:CertDigest>`
    + `<ds:DigestMethod Algorithm="${ALG_SHA1}"></ds:DigestMethod><ds:DigestValue>${certDigest}</ds:DigestValue></etsi:CertDigest>`
    + `<etsi:IssuerSerial><ds:X509IssuerName>${escTexto(nombreEmisor(cert))}</ds:X509IssuerName>`
    + `<ds:X509SerialNumber>${serial}</ds:X509SerialNumber></etsi:IssuerSerial></etsi:Cert></etsi:SigningCertificate>`
    + `</etsi:SignedSignatureProperties><etsi:SignedDataObjectProperties><etsi:DataObjectFormat ObjectReference="#${refId}">`
    + '<etsi:Description>contenido comprobante</etsi:Description><etsi:MimeType>text/xml</etsi:MimeType>'
    + '</etsi:DataObjectFormat></etsi:SignedDataObjectProperties></etsi:SignedProperties>';

  // 3. KeyInfo
  const keyInfo = (ns) => `<ds:KeyInfo${ns}Id="${certId}"><ds:X509Data><ds:X509Certificate>${certB64}</ds:X509Certificate></ds:X509Data>`
    + `<ds:KeyValue><ds:RSAKeyValue><ds:Modulus>${modulus}</ds:Modulus><ds:Exponent>${exponent}</ds:Exponent></ds:RSAKeyValue></ds:KeyValue></ds:KeyInfo>`;

  // En C14N inclusiva, los nodos firmados heredan las declaraciones xmlns:ds y xmlns:etsi de ds:Signature.
  const conNs = ` ${NS_DECL} `;
  const digestSP = sha1b64(signedProps(conNs));
  const digestKI = sha1b64(keyInfo(conNs));

  const signedInfo = (ns) => `<ds:SignedInfo${ns}Id="Signature-SignedInfo${n0}">`
    + '<ds:CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"></ds:CanonicalizationMethod>'
    + '<ds:SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"></ds:SignatureMethod>'
    + `<ds:Reference Id="SignedPropertiesID${n0}" Type="http://uri.etsi.org/01903#SignedProperties" URI="#${spId}">`
    + `<ds:DigestMethod Algorithm="${ALG_SHA1}"></ds:DigestMethod><ds:DigestValue>${digestSP}</ds:DigestValue></ds:Reference>`
    + `<ds:Reference URI="#${certId}"><ds:DigestMethod Algorithm="${ALG_SHA1}"></ds:DigestMethod><ds:DigestValue>${digestKI}</ds:DigestValue></ds:Reference>`
    + `<ds:Reference Id="${refId}" URI="#comprobante"><ds:Transforms><ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"></ds:Transform></ds:Transforms>`
    + `<ds:DigestMethod Algorithm="${ALG_SHA1}"></ds:DigestMethod><ds:DigestValue>${digestComprobante}</ds:DigestValue></ds:Reference></ds:SignedInfo>`;

  // 4. Firma RSA-SHA1 de SignedInfo canonicalizado.
  const md = forge.md.sha1.create();
  md.update(signedInfo(conNs), 'utf8');
  const signatureValue = b64(key.sign(md));

  const firma = `<ds:Signature ${NS_DECL} Id="${sigId}">${signedInfo(' ')}`
    + `<ds:SignatureValue Id="SignatureValue${n()}">${signatureValue}</ds:SignatureValue>${keyInfo(' ')}`
    + `<ds:Object Id="${sigId}-Object${n()}"><etsi:QualifyingProperties Target="#${sigId}">${signedProps(' ')}</etsi:QualifyingProperties></ds:Object></ds:Signature>`;

  const cierre = `</${raiz}>`;
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + xmlComprobante.slice(0, -cierre.length) + firma + cierre;
}

module.exports = { abrirP12, elegirParFirma, infoCertificado, firmarXml };
