'use strict';
// Configuración del emisor y comprobantes electrónicos.
const express = require('express');
const multer = require('multer');
const { db } = require('../db');
const { requerirSesion, soloAdmin } = require('../auth');
const { auditar } = require('../auditoria');
const { cifrar } = require('../secretos');
const { abrirP12, infoCertificado } = require('../sri/firma');
const { validarRuc } = require('../sri/identificacion');
const { URLS, TARIFAS_IVA, TARIFAS_IVA_PERMITIDAS, FORMAS_PAGO } = require('../sri/catalogos');
const emision = require('../sri/emision');
const { generarRide } = require('../sri/ride');
const { enviarComprobante, smtpConfigurado } = require('../correo');
const config = require('../config');

const r = express.Router();
const subida = multer({ storage: multer.memoryStorage(), limits: { fileSize: 200 * 1024, files: 1 } });
r.use(requerirSesion);

const REGIMENES = ['GENERAL', 'RIMPE_EMPRENDEDOR', 'RIMPE_NEGOCIO_POPULAR'];

function emisorPublico(e) {
  if (!e) return null;
  return {
    ruc: e.ruc, razon_social: e.razon_social, nombre_comercial: e.nombre_comercial, dir_matriz: e.dir_matriz,
    obligado_contabilidad: !!e.obligado_contabilidad, contribuyente_especial: e.contribuyente_especial, agente_retencion: e.agente_retencion,
    regimen: e.regimen, ambiente: e.ambiente, certificado: e.cert_info ? JSON.parse(e.cert_info) : null,
  };
}

// ---- Catálogos y puntos de emisión (todos los usuarios)
r.get('/sri/catalogos', (req, res) => res.json({
  tarifasIva: TARIFAS_IVA_PERMITIDAS.map((c) => ({ codigo: c, ...TARIFAS_IVA[c] })),
  formasPago: Object.entries(FORMAS_PAGO).map(([k, v]) => ({ codigo: String(k).padStart(2, '0'), nombre: v })),
  limiteConsumidorFinal: config.sri.limiteConsumidorFinal,
}));

r.get('/sri/config', async (req, res) => {
  const emisor = emisorPublico(await emision.obtenerEmisor());
  const establecimientos = await db('establecimientos').orderBy('codigo');
  const puntos = await db('puntos_emision').orderBy(['establecimiento_id', 'codigo']);
  res.json({ emisor, establecimientos, puntos, smtp: smtpConfigurado() });
});

// ---- Configuración (solo administrador)
r.put('/sri/emisor', soloAdmin, async (req, res) => {
  const b = req.body || {};
  const errores = [];
  if (!validarRuc(String(b.ruc || ''))) errores.push('RUC inválido');
  if (!String(b.razon_social || '').trim()) errores.push('Razón social obligatoria');
  if (!String(b.dir_matriz || '').trim()) errores.push('Dirección matriz obligatoria');
  if (!REGIMENES.includes(b.regimen)) errores.push('Régimen inválido');
  if (![1, 2].includes(Number(b.ambiente))) errores.push('Ambiente inválido');
  if (b.contribuyente_especial && !/^[A-Za-z0-9-]{3,13}$/.test(b.contribuyente_especial)) errores.push('Número de contribuyente especial inválido');
  if (b.agente_retencion && !/^\d{1,8}$/.test(b.agente_retencion)) errores.push('Resolución de agente de retención inválida (solo números, máx. 8)');
  if (errores.length) return res.status(400).json({ error: errores.join('. ') });
  const actual = await emision.obtenerEmisor();
  if (Number(b.ambiente) === 2 && (!actual?.cert_info)) return res.status(400).json({ error: 'Carga el certificado de firma antes de pasar a producción' });
  const fila = {
    ruc: b.ruc, razon_social: String(b.razon_social).trim().slice(0, 300), nombre_comercial: String(b.nombre_comercial || '').trim().slice(0, 300) || null,
    dir_matriz: String(b.dir_matriz).trim().slice(0, 300), obligado_contabilidad: !!b.obligado_contabilidad,
    contribuyente_especial: b.contribuyente_especial || null, agente_retencion: b.agente_retencion || null, regimen: b.regimen,
    ambiente: Number(b.ambiente), updated_at: new Date(),
  };
  if (actual) await db('emisor').where({ id: 1 }).update(fila); else await db('emisor').insert({ id: 1, ...fila });
  await auditar(req, 'EMISOR_ACTUALIZADO', `RUC ${fila.ruc}, ambiente ${fila.ambiente === 2 ? 'PRODUCCIÓN' : 'PRUEBAS'}`);
  res.json({ emisor: emisorPublico(await emision.obtenerEmisor()) });
});

r.post('/sri/certificado', soloAdmin, subida.single('archivo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Selecciona el archivo .p12' });
  const password = String(req.body?.password || '');
  let info;
  try {
    const { cert } = abrirP12(req.file.buffer, password);
    info = infoCertificado(cert);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  if (new Date(info.validoHasta) < new Date()) return res.status(400).json({ error: `El certificado venció el ${info.validoHasta.slice(0, 10)}` });
  const actual = await emision.obtenerEmisor();
  const fila = { cert_p12_enc: cifrar(req.file.buffer), cert_pass_enc: cifrar(password), cert_info: JSON.stringify(info), updated_at: new Date() };
  if (actual) await db('emisor').where({ id: 1 }).update(fila); else await db('emisor').insert({ id: 1, ...fila });
  await auditar(req, 'CERTIFICADO_CARGADO', `${info.titular} (vence ${info.validoHasta.slice(0, 10)})`);
  res.json({ certificado: info });
});

r.post('/sri/establecimientos', soloAdmin, async (req, res) => {
  const { id, codigo, direccion, nombre_comercial, activo = true } = req.body || {};
  if (!/^\d{3}$/.test(codigo || '') || codigo === '000') return res.status(400).json({ error: 'Código de establecimiento: 3 dígitos (001-999)' });
  if (!String(direccion || '').trim()) return res.status(400).json({ error: 'Dirección obligatoria' });
  const fila = { codigo, direccion: String(direccion).trim().slice(0, 300), nombre_comercial: nombre_comercial || null, activo: !!activo };
  try {
    if (id) await db('establecimientos').where({ id }).update(fila); else await db('establecimientos').insert(fila);
  } catch { return res.status(409).json({ error: 'Ya existe un establecimiento con ese código' }); }
  await auditar(req, 'ESTABLECIMIENTO', `${codigo} ${fila.direccion}`);
  res.json({ ok: true });
});

r.post('/sri/puntos', soloAdmin, async (req, res) => {
  const { id, establecimiento_id, codigo, descripcion, activo = true, secuencialInicial } = req.body || {};
  if (!/^\d{3}$/.test(codigo || '') || codigo === '000') return res.status(400).json({ error: 'Código de punto de emisión: 3 dígitos (001-999)' });
  if (!(await db('establecimientos').where({ id: establecimiento_id }).first())) return res.status(400).json({ error: 'Establecimiento inválido' });
  const fila = { establecimiento_id, codigo, descripcion: descripcion || null, activo: !!activo };
  let puntoId = id;
  try {
    if (id) await db('puntos_emision').where({ id }).update(fila);
    else { const [row] = await db('puntos_emision').insert(fila).returning('id'); puntoId = typeof row === 'object' ? row.id : row; }
  } catch { return res.status(409).json({ error: 'Ya existe ese punto de emisión en el establecimiento' }); }
  // Secuencial inicial (p. ej. si ya emitías facturas electrónicas con otro sistema). Nunca se permite retroceder.
  if (secuencialInicial) {
    const n = Number(secuencialInicial);
    const emisor = await emision.obtenerEmisor();
    const amb = emisor?.ambiente || 1;
    if (!Number.isInteger(n) || n < 1 || n > 999999999) return res.status(400).json({ error: 'Secuencial inicial inválido' });
    const f = { punto_emision_id: puntoId, cod_doc: '01', ambiente: amb };
    const actual = await db('secuenciales').where(f).first();
    if (actual && Number(actual.siguiente) > n) return res.status(400).json({ error: `El secuencial no puede retroceder (siguiente actual: ${actual.siguiente})` });
    if (actual) await db('secuenciales').where(f).update({ siguiente: n }); else await db('secuenciales').insert({ ...f, siguiente: n });
    await auditar(req, 'SECUENCIAL', `Punto ${codigo}: siguiente factura ${n} (ambiente ${amb})`);
  }
  await auditar(req, 'PUNTO_EMISION', `${codigo} ${descripcion || ''}`);
  res.json({ ok: true });
});

r.get('/sri/conexion', soloAdmin, async (req, res) => {
  const emisor = await emision.obtenerEmisor();
  const amb = emisor?.ambiente || 1;
  const prueba = async (url) => {
    const t0 = Date.now();
    try {
      const resp = await fetch(`${url}?wsdl`, { signal: AbortSignal.timeout(15000) });
      return { ok: resp.ok, ms: Date.now() - t0, http: resp.status };
    } catch (e) { return { ok: false, error: e.message }; }
  };
  let certificado = { ok: false, error: 'No configurado' };
  try { await emision.certificadoActivo(emisor); certificado = { ok: true, ...JSON.parse(emisor.cert_info) }; } catch (e) { certificado = { ok: false, error: e.message }; }
  res.json({ ambiente: amb, recepcion: await prueba(URLS[amb].recepcion), autorizacion: await prueba(URLS[amb].autorizacion), certificado });
});

r.get('/sri/logs', soloAdmin, async (req, res) => {
  const q = db('sri_log').orderBy('id', 'desc').limit(300);
  if (req.query.comprobante) q.where({ comprobante_id: req.query.comprobante });
  res.json(await q);
});

// ---- Comprobantes
const resumen = (c) => ({
  id: c.id, cod_doc: c.cod_doc, numero: `${c.estab}-${c.pto_emi}-${c.secuencial}`, clave_acceso: c.clave_acceso, fecha_emision: c.fecha_emision,
  ambiente: c.ambiente, comprador_id: c.comprador_id, comprador_razon: c.comprador_razon, comprador_email: c.comprador_email,
  total_sin_impuestos: Number(c.total_sin_impuestos), total_iva: Number(c.total_iva), importe_total: Number(c.importe_total), estado: c.estado,
  numero_autorizacion: c.numero_autorizacion, fecha_autorizacion: c.fecha_autorizacion, mensajes: c.mensajes ? JSON.parse(c.mensajes) : [],
  intentos: c.intentos, ref_local: c.ref_local, email_enviado_at: c.email_enviado_at, created_at: c.created_at,
});

r.post('/comprobantes/facturas', async (req, res) => {
  const { entrada, puntoEmisionId, idempotencyKey, refLocal } = req.body || {};
  if (!idempotencyKey || !/^[A-Za-z0-9-]{8,64}$/.test(idempotencyKey)) return res.status(400).json({ error: 'Falta la clave de idempotencia' });
  const c = await emision.emitirFactura({ entrada, puntoEmisionId, idempotencyKey, refLocal, usuarioId: req.user.id });
  await auditar(req, 'FACTURA_EMITIDA', `${c.estab}-${c.pto_emi}-${c.secuencial} USD ${Number(c.importe_total).toFixed(2)} → ${c.estado}`);
  res.status(201).json(resumen(c));
});

r.get('/comprobantes', async (req, res) => {
  const q = db('comprobantes').orderBy('id', 'desc').limit(Math.min(Number(req.query.limite) || 200, 1000));
  if (req.query.estado) q.whereIn('estado', String(req.query.estado).split(','));
  if (req.query.q) q.where((w) => w.where('comprador_razon', 'like', `%${req.query.q}%`).orWhere('comprador_id', 'like', `%${req.query.q}%`).orWhere('secuencial', 'like', `%${req.query.q}%`));
  if (req.query.ref) q.whereIn('ref_local', String(req.query.ref).split(','));
  res.json((await q).map(resumen));
});

async function cargar(req, res) {
  const c = await db('comprobantes').where({ id: req.params.id }).first();
  if (!c) res.status(404).json({ error: 'Comprobante no encontrado' });
  return c;
}

r.get('/comprobantes/:id', async (req, res) => { const c = await cargar(req, res); if (c) res.json(resumen(c)); });

r.post('/comprobantes/:id/procesar', async (req, res) => {
  const c = await cargar(req, res); if (!c) return;
  if (emision.PENDIENTES.includes(c.estado)) {
    await db('comprobantes').where({ id: c.id }).update({ intentos: 0 });
    await emision.procesar(c.id);
  }
  res.json(resumen(await db('comprobantes').where({ id: c.id }).first()));
});

r.post('/comprobantes/:id/corregir', soloAdmin, async (req, res) => {
  const c = await emision.corregirYReenviar(Number(req.params.id), req.body?.entrada);
  await auditar(req, 'FACTURA_CORREGIDA', `${c.estab}-${c.pto_emi}-${c.secuencial} → ${c.estado}`);
  res.json(resumen(c));
});

r.get('/comprobantes/:id/ride', async (req, res) => {
  const c = await cargar(req, res); if (!c) return;
  const pdf = await generarRide(c);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="FACTURA-${c.estab}-${c.pto_emi}-${c.secuencial}.pdf"`);
  res.send(pdf);
});

r.get('/comprobantes/:id/xml', async (req, res) => {
  const c = await cargar(req, res); if (!c) return;
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${c.clave_acceso}${c.xml_autorizado ? '' : '-firmado-sin-autorizar'}.xml"`);
  res.send(c.xml_autorizado || c.xml_firmado);
});

r.post('/comprobantes/:id/email', async (req, res) => {
  const c = await cargar(req, res); if (!c) return;
  const destino = req.body?.email ? String(req.body.email).trim() : undefined;
  if (destino && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destino)) return res.status(400).json({ error: 'Correo inválido' });
  await enviarComprobante(c.id, destino);
  await auditar(req, 'FACTURA_ENVIADA', `${c.estab}-${c.pto_emi}-${c.secuencial} a ${destino || c.comprador_email}`);
  res.json({ ok: true });
});

// ---- Reporte de ventas autorizadas por tarifa de IVA (apoyo para la declaración; no reemplaza la revisión contable).
r.get('/reportes/ventas', soloAdmin, async (req, res) => {
  const { desde, hasta } = req.query; // aaaa-mm-dd
  const filas = await db('comprobantes').where({ estado: 'AUTORIZADO', cod_doc: '01' });
  const aIso = (f) => f.split('/').reverse().join('-');
  const sel = filas.filter((c) => (!desde || aIso(c.fecha_emision) >= desde) && (!hasta || aIso(c.fecha_emision) <= hasta));
  const porTarifa = {};
  for (const c of sel) {
    for (const g of JSON.parse(c.datos).totalConImpuestos) {
      const t = (porTarifa[g.codigoPorcentaje] ||= { codigo: g.codigoPorcentaje, nombre: TARIFAS_IVA[g.codigoPorcentaje]?.nombre, base: 0, iva: 0 });
      t.base = Math.round((t.base + g.baseImponible) * 100) / 100;
      t.iva = Math.round((t.iva + g.valor) * 100) / 100;
    }
  }
  const total = sel.reduce((a, c) => a + Number(c.importe_total), 0);
  res.json({ cantidad: sel.length, total: Math.round(total * 100) / 100, porTarifa: Object.values(porTarifa), comprobantes: sel.map(resumen) });
});

module.exports = r;
