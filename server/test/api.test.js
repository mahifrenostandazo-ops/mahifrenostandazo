'use strict';
process.env.NODE_ENV = 'test';
process.env.SRI_ESPERA_AUTORIZACION_MS = '0';
process.env.ADMIN_INITIAL_PASSWORD = 'Admin12345';
const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { crearApp, prepararBase } = require('../src/app');
const emision = require('../src/sri/emision');
const { db } = require('../src/db');
const { p12DePrueba, entradaFactura } = require('./helpers');

// SRI simulado SOLO para pruebas: responde según el modo configurado.
let modo = 'ok';
const llamadas = [];
emision.setFetch(async (url, opts) => {
  llamadas.push({ url, body: opts.body });
  if (modo === 'caido') throw new Error('ECONNREFUSED');
  const env = (b) => ({ ok: true, status: 200, text: async () => `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>${b}</soap:Body></soap:Envelope>` });
  if (url.includes('Recepcion')) {
    if (modo === 'devuelta') {
      return env('<ns2:validarComprobanteResponse xmlns:ns2="http://ec.gob.sri.ws.recepcion"><RespuestaRecepcionComprobante><estado>DEVUELTA</estado><comprobantes><comprobante><claveAcceso>x</claveAcceso><mensajes><mensaje><identificador>35</identificador><mensaje>DOCUMENTO INVÁLIDO</mensaje><tipo>ERROR</tipo></mensaje></mensajes></comprobante></comprobantes></RespuestaRecepcionComprobante></ns2:validarComprobanteResponse>');
    }
    return env('<ns2:validarComprobanteResponse xmlns:ns2="http://ec.gob.sri.ws.recepcion"><RespuestaRecepcionComprobante><estado>RECIBIDA</estado><comprobantes/></RespuestaRecepcionComprobante></ns2:validarComprobanteResponse>');
  }
  const clave = opts.body.match(/<claveAccesoComprobante>(\d+)</)[1];
  if (modo === 'procesando') {
    return env(`<ns2:autorizacionComprobanteResponse xmlns:ns2="http://ec.gob.sri.ws.autorizacion"><RespuestaAutorizacionComprobante><claveAccesoConsultada>${clave}</claveAccesoConsultada><numeroComprobantes>0</numeroComprobantes><autorizaciones/></RespuestaAutorizacionComprobante></ns2:autorizacionComprobanteResponse>`);
  }
  return env(`<ns2:autorizacionComprobanteResponse xmlns:ns2="http://ec.gob.sri.ws.autorizacion"><RespuestaAutorizacionComprobante><claveAccesoConsultada>${clave}</claveAccesoConsultada><numeroComprobantes>1</numeroComprobantes><autorizaciones><autorizacion><estado>AUTORIZADO</estado><numeroAutorizacion>${clave}</numeroAutorizacion><fechaAutorizacion>2026-12-12T10:00:00-05:00</fechaAutorizacion><ambiente>PRUEBAS</ambiente><comprobante><![CDATA[<factura/>]]></comprobante><mensajes/></autorizacion></autorizaciones></RespuestaAutorizacionComprobante></ns2:autorizacionComprobanteResponse>`);
});

let app; let admin; let vendedor; let puntoId;
const auth = (t) => ({ Authorization: `Bearer ${t}` });

test.before(async () => {
  await prepararBase();
  app = crearApp();
  const r = await request(app).post('/api/auth/login').send({ usuario: 'admin', password: 'Admin12345' });
  assert.equal(r.status, 200);
  admin = r.body.token;
});
test.after(() => db.destroy());

test('login rechaza credenciales incorrectas y las rutas exigen sesión', async () => {
  assert.equal((await request(app).post('/api/auth/login').send({ usuario: 'admin', password: 'x' })).status, 401);
  assert.equal((await request(app).get('/api/comprobantes')).status, 401);
});

test('usuarios: contraseña segura y control de roles', async () => {
  assert.equal((await request(app).post('/api/usuarios').set(auth(admin)).send({ nombre: 'Ana', usuario: 'ana', password: '123', rol: 'Vendedor' })).status, 400);
  assert.equal((await request(app).post('/api/usuarios').set(auth(admin)).send({ nombre: 'Ana', usuario: 'ana', password: 'Vende1234', rol: 'Vendedor' })).status, 201);
  vendedor = (await request(app).post('/api/auth/login').send({ usuario: 'ana', password: 'Vende1234' })).body.token;
  assert.equal((await request(app).put('/api/sri/emisor').set(auth(vendedor)).send({})).status, 403);
  assert.equal((await request(app).get('/api/usuarios').set(auth(vendedor))).status, 403);
});

test('no se puede facturar sin configurar emisor y certificado', async () => {
  const r = await request(app).post('/api/comprobantes/facturas').set(auth(admin)).send({ entrada: entradaFactura(), puntoEmisionId: 1, idempotencyKey: 'sin-config-0001' });
  assert.equal(r.status, 400);
});

test('configuración del emisor, certificado, establecimiento y punto de emisión', async () => {
  let r = await request(app).put('/api/sri/emisor').set(auth(admin)).send({ ruc: '123', razon_social: '', dir_matriz: '', regimen: 'GENERAL', ambiente: 1 });
  assert.equal(r.status, 400);
  r = await request(app).put('/api/sri/emisor').set(auth(admin)).send({ ruc: '1710034065001', razon_social: 'TANDAZO PRUEBA', nombre_comercial: 'MAHIFRENOS', dir_matriz: 'Guayaquil', regimen: 'GENERAL', ambiente: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const { buffer, password } = p12DePrueba();
  r = await request(app).post('/api/sri/certificado').set(auth(admin)).field('password', 'mala').attach('archivo', buffer, 'firma.p12');
  assert.equal(r.status, 400);
  r = await request(app).post('/api/sri/certificado').set(auth(admin)).field('password', password).attach('archivo', buffer, 'firma.p12');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.certificado.titular, /PRUEBAS/);
  const cfg = await request(app).get('/api/sri/config').set(auth(admin));
  assert.ok(!JSON.stringify(cfg.body).includes('cert_p12_enc'), 'no debe exponer el certificado');
  assert.ok(!JSON.stringify(cfg.body).includes(password), 'no debe exponer la contraseña');
  assert.equal((await request(app).post('/api/sri/establecimientos').set(auth(admin)).send({ codigo: '001', direccion: 'Av. Domingo Comín' })).status, 200);
  const est = (await request(app).get('/api/sri/config').set(auth(admin))).body.establecimientos[0];
  assert.equal((await request(app).post('/api/sri/puntos').set(auth(admin)).send({ establecimiento_id: est.id, codigo: '001', descripcion: 'Caja 1' })).status, 200);
  puntoId = (await request(app).get('/api/sri/config').set(auth(admin))).body.puntos[0].id;
});

test('emite factura, el SRI la recibe y autoriza; idempotente y numeración secuencial', async () => {
  modo = 'ok';
  const body = { entrada: entradaFactura(), puntoEmisionId: puntoId, idempotencyKey: 'venta-0000000001', refLocal: 'loc1' };
  const r = await request(app).post('/api/comprobantes/facturas').set(auth(vendedor)).send(body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.estado, 'AUTORIZADO');
  assert.equal(r.body.numero, '001-001-000000001');
  assert.equal(r.body.numero_autorizacion, r.body.clave_acceso);
  assert.ok(llamadas.some((l) => l.url.endsWith('/RecepcionComprobantesOffline')));
  // Mismo idempotencyKey: no duplica.
  const r2 = await request(app).post('/api/comprobantes/facturas').set(auth(vendedor)).send(body);
  assert.equal(r2.body.id, r.body.id);
  const r3 = await request(app).post('/api/comprobantes/facturas').set(auth(vendedor)).send({ ...body, idempotencyKey: 'venta-0000000002' });
  assert.equal(r3.body.numero, '001-001-000000002');
  // RIDE y XML
  const pdf = await request(app).get(`/api/comprobantes/${r.body.id}/ride`).set(auth(vendedor)).buffer(true).parse((res, cb) => { const b = []; res.on('data', (c) => b.push(c)); res.on('end', () => cb(null, Buffer.concat(b))); });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');
  const xml = await request(app).get(`/api/comprobantes/${r.body.id}/xml`).set(auth(vendedor));
  assert.match(xml.text, /<estado>AUTORIZADO<\/estado>/);
});

test('sin conexión: queda pendiente (no autorizada) y la contingencia la recupera', async () => {
  modo = 'caido';
  const r = await request(app).post('/api/comprobantes/facturas').set(auth(admin)).send({ entrada: entradaFactura(), puntoEmisionId: puntoId, idempotencyKey: 'venta-0000000003' });
  assert.equal(r.status, 201);
  assert.equal(r.body.estado, 'ERROR_ENVIO');
  assert.equal(r.body.numero_autorizacion, null);
  modo = 'ok';
  await db('comprobantes').where({ id: r.body.id }).update({ proximo_intento: new Date(Date.now() - 1000) });
  await emision.procesarPendientes();
  const c = await request(app).get(`/api/comprobantes/${r.body.id}`).set(auth(admin));
  assert.equal(c.body.estado, 'AUTORIZADO');
});

test('SRI en procesamiento: queda EN_PROCESO hasta tener respuesta', async () => {
  modo = 'procesando';
  const r = await request(app).post('/api/comprobantes/facturas').set(auth(admin)).send({ entrada: entradaFactura(), puntoEmisionId: puntoId, idempotencyKey: 'venta-0000000004' });
  assert.equal(r.body.estado, 'EN_PROCESO');
  modo = 'ok';
  const p = await request(app).post(`/api/comprobantes/${r.body.id}/procesar`).set(auth(admin));
  assert.equal(p.body.estado, 'AUTORIZADO');
});

test('comprobante DEVUELTO conserva mensajes y se corrige con la misma clave', async () => {
  modo = 'devuelta';
  const r = await request(app).post('/api/comprobantes/facturas').set(auth(admin)).send({ entrada: entradaFactura(), puntoEmisionId: puntoId, idempotencyKey: 'venta-0000000005' });
  assert.equal(r.body.estado, 'DEVUELTA');
  assert.equal(r.body.mensajes[0].identificador, '35');
  modo = 'ok';
  const c = await request(app).post(`/api/comprobantes/${r.body.id}/corregir`).set(auth(admin)).send({});
  assert.equal(c.body.estado, 'AUTORIZADO');
  assert.equal(c.body.clave_acceso, r.body.clave_acceso);
});

test('datos inválidos devuelven 400 con detalles y no consumen secuencial', async () => {
  const antes = await db('secuenciales').first();
  const r = await request(app).post('/api/comprobantes/facturas').set(auth(admin)).send({ entrada: { comprador: { identificacion: '1234567890' }, items: [] }, puntoEmisionId: puntoId, idempotencyKey: 'venta-0000000006' });
  assert.equal(r.status, 400);
  assert.ok(r.body.detalles.length >= 1);
  assert.equal(Number((await db('secuenciales').first()).siguiente), Number(antes.siguiente));
});

test('estado compartido: control de versiones y sin usuarios', async () => {
  let r = await request(app).put('/api/estado').set(auth(admin)).send({ data: { products: [], users: [{ pass: 'x' }] }, version: 0 });
  assert.equal(r.body.version, 1);
  r = await request(app).put('/api/estado').set(auth(vendedor)).send({ data: { products: [1] }, version: 0 });
  assert.equal(r.status, 409);
  const g = await request(app).get('/api/estado').set(auth(admin));
  assert.equal(g.body.data.users, undefined);
});

test('reporte de ventas por tarifa', async () => {
  const r = await request(app).get('/api/reportes/ventas').set(auth(admin));
  assert.equal(r.status, 200);
  assert.ok(r.body.cantidad >= 4);
  assert.ok(r.body.porTarifa.find((t) => t.codigo === '4'));
});

test('Excel automático: guarda ventas.xlsx y la copia del día; avisa si el archivo está bloqueado', async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const config = require('../src/config');
  const excelAuto = require('../src/reportes/excelAuto');
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'excel-auto-'));
  config.carpetaExcel = carpeta;
  try {
    const estado = await request(app).get('/api/estado').set(auth(admin));
    const datos = { ...(estado.body.data || {}), docs: [{ id: 'v1', type: 'venta', num: 'N-1', date: new Date().toISOString(), total: 11.5, tax: 1.5, dsc: 0, status: 'activa', clientName: 'Cliente' }] };
    assert.equal((await request(app).put('/api/estado').set(auth(admin)).send({ data: datos, version: estado.body.version })).status, 200);
    await excelAuto.guardarAhora();
    const hoy = new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
    assert.ok(fs.statSync(path.join(carpeta, 'ventas.xlsx')).size > 1000);
    assert.ok(fs.existsSync(path.join(carpeta, 'historial', `ventas-${hoy}.xlsx`)));
    const i = (await request(app).get('/api/reportes/excel-auto').set(auth(admin))).body;
    assert.equal(i.activo, true);
    assert.equal(i.error, '');
    assert.ok(i.ultima);
    assert.equal((await request(app).get('/api/reportes/excel-auto').set(auth(vendedor))).status, 403);
    // Si en lugar del archivo hay algo que no se puede reemplazar, avisa sin romper nada.
    fs.rmSync(path.join(carpeta, 'ventas.xlsx'));
    fs.mkdirSync(path.join(carpeta, 'ventas.xlsx'));
    await excelAuto.guardarAhora();
    assert.match(excelAuto.info().error, /ventas\.xlsx/);
    assert.equal(fs.readdirSync(carpeta).filter((n) => n.endsWith('.tmp')).length, 0);
  } finally {
    config.carpetaExcel = '';
    fs.rmSync(carpeta, { recursive: true, force: true });
  }
});

test('catálogo: foto del producto (solo JPG/PNG, solo admin) y PDF A4', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  assert.equal((await request(app).put('/api/productos/px1/foto').set(auth(vendedor)).attach('foto', png, 'f.png')).status, 403);
  assert.equal((await request(app).put('/api/productos/px1/foto').set(auth(admin)).attach('foto', Buffer.from('<svg/>'), 'f.png')).status, 400);
  assert.equal((await request(app).put('/api/productos/..%2Fx/foto').set(auth(admin)).attach('foto', png, 'f.png')).status, 400);
  assert.equal((await request(app).put('/api/productos/px1/foto').set(auth(admin)).attach('foto', png, 'f.png')).status, 200);
  const g = await request(app).get('/api/productos/px1/foto').set(auth(vendedor));
  assert.equal(g.status, 200);
  assert.equal(g.headers['content-type'], 'image/png');
  const estado = await request(app).get('/api/estado').set(auth(admin));
  const datos = { ...(estado.body.data || {}), products: [{ id: 'px1', name: 'Pastillas', code: '7701', oem: 'OEM-1', codVenta: 'VTA-001', cat: 'FRENOS', price: 10, iva: '4', foto: 1 }] };
  assert.equal((await request(app).put('/api/estado').set(auth(admin)).send({ data: datos, version: estado.body.version })).status, 200);
  const pdf = await request(app).get('/api/catalogo.pdf').set(auth(vendedor)).buffer(true).parse((res, cb) => { const d = []; res.on('data', (c) => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');
  assert.equal((await request(app).get('/api/catalogo.pdf?cat=NO-EXISTE').set(auth(admin))).status, 404);
  assert.equal((await request(app).delete('/api/productos/px1/foto').set(auth(admin))).status, 200);
  assert.equal((await request(app).get('/api/productos/px1/foto').set(auth(admin))).status, 404);
});
