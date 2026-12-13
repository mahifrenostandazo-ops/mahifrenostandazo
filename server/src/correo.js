'use strict';
const nodemailer = require('nodemailer');
const config = require('./config');
const { db } = require('./db');
const { generarRide } = require('./sri/ride');

const smtpConfigurado = () => Boolean(config.smtp.host && config.smtp.from);

let transporte;
function obtenerTransporte() {
  transporte ||= nodemailer.createTransport({
    host: config.smtp.host, port: config.smtp.port, secure: config.smtp.secure,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });
  return transporte;
}

/** Envía RIDE (PDF) y XML autorizado al correo del comprador. Solo comprobantes AUTORIZADOS. */
async function enviarComprobante(id, destino) {
  if (!smtpConfigurado()) throw Object.assign(new Error('El correo (SMTP) no está configurado en el servidor'), { status: 400 });
  const c = await db('comprobantes').where({ id }).first();
  if (!c) throw Object.assign(new Error('Comprobante no encontrado'), { status: 404 });
  if (c.estado !== 'AUTORIZADO') throw Object.assign(new Error('Solo se envían comprobantes autorizados por el SRI'), { status: 400 });
  const para = destino || c.comprador_email;
  if (!para) throw Object.assign(new Error('El cliente no tiene correo registrado'), { status: 400 });
  const d = JSON.parse(c.datos);
  const num = `${c.estab}-${c.pto_emi}-${c.secuencial}`;
  await obtenerTransporte().sendMail({
    from: config.smtp.from,
    to: para,
    subject: `Factura electrónica ${num} - ${d.emisor.nombre_comercial || d.emisor.razon_social}`,
    text: `Estimado(a) ${c.comprador_razon}:\n\nAdjuntamos su factura electrónica No. ${num} por USD ${Number(c.importe_total).toFixed(2)}.\n`
      + `Número de autorización: ${c.numero_autorizacion}\n\nPuede verificar su validez en el portal del SRI.\n\n${d.emisor.razon_social}`,
    attachments: [
      { filename: `FACTURA-${num}.pdf`, content: await generarRide(c) },
      { filename: `FACTURA-${num}.xml`, content: c.xml_autorizado },
    ],
  });
  await db('comprobantes').where({ id }).update({ email_enviado_at: new Date() });
  await db('sri_log').insert({ comprobante_id: id, operacion: 'correo', resultado: 'ENVIADO', detalle: para });
}

module.exports = { enviarComprobante, smtpConfigurado };
