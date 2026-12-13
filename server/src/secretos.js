'use strict';
// Cifrado AES-256-GCM para el certificado .p12 y su contraseña.
const crypto = require('crypto');
const config = require('./config');

const key = crypto.createHash('sha256').update(String(config.masterKey)).digest();

function cifrar(buf) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf), 'utf8')), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}

function descifrar(texto) {
  const [v, iv, tag, data] = String(texto).split(':');
  if (v !== 'v1') throw new Error('Formato de secreto no reconocido');
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]);
}

module.exports = { cifrar, descifrar };
