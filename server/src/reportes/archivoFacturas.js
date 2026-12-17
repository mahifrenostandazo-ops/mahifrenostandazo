'use strict';
// Archivo de facturas: un .zip con el PDF A4 (RIDE) y el XML de cada factura,
// ordenado en carpetas Año / Mes / Día. Se genera de a pocas facturas por vez y se
// envía mientras se arma (sin cargar todo en memoria), para no saturar el servidor.
const archiver = require('archiver');
const { db } = require('../db');
const { generarRide } = require('../sri/ride');
const { datosNegocio } = require('../pdf/a4');

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const dd = (n) => String(n).padStart(2, '0');
const LOTE = 25;

// "Hoy" en Ecuador (UTC-5) como fecha UTC a medianoche.
function hoyEcuador(ahora = new Date()) {
  const l = new Date(ahora.getTime() - 5 * 3600 * 1000);
  return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()));
}
const clave = (f) => `${f.getUTCFullYear()}-${dd(f.getUTCMonth() + 1)}-${dd(f.getUTCDate())}`;

/**
 * Rango de fechas (aaaa-mm-dd, inclusive) del período pedido.
 * periodo: dia | semana (lunes a domingo) | mes | anio; o mes=aaaa-mm para un mes cualquiera.
 */
function rango({ periodo, mes }, ahora = new Date()) {
  if (mes) {
    const m = /^(\d{4})-(\d{2})$/.exec(mes);
    if (!m || +m[2] < 1 || +m[2] > 12) return null;
    const fin = new Date(Date.UTC(+m[1], +m[2], 0));
    return { desde: `${m[1]}-${m[2]}-01`, hasta: clave(fin), nombre: `${m[1]}-${m[2]}-${MESES[+m[2] - 1]}` };
  }
  const h = hoyEcuador(ahora);
  if (periodo === 'dia') return { desde: clave(h), hasta: clave(h), nombre: clave(h) };
  if (periodo === 'semana') {
    const lu = new Date(h); lu.setUTCDate(lu.getUTCDate() - ((lu.getUTCDay() + 6) % 7));
    const dom = new Date(lu); dom.setUTCDate(dom.getUTCDate() + 6);
    return { desde: clave(lu), hasta: clave(dom), nombre: `semana-${clave(lu)}-al-${clave(dom)}` };
  }
  if (periodo === 'mes') {
    const fin = new Date(Date.UTC(h.getUTCFullYear(), h.getUTCMonth() + 1, 0));
    return { desde: clave(fin).slice(0, 8) + '01', hasta: clave(fin), nombre: `${clave(h).slice(0, 7)}-${MESES[h.getUTCMonth()]}` };
  }
  if (periodo === 'anio') {
    const a = h.getUTCFullYear();
    return { desde: `${a}-01-01`, hasta: `${a}-12-31`, nombre: String(a) };
  }
  return null;
}

// fecha_emision se guarda como dd/mm/aaaa (formato del SRI).
const claveEmision = (f) => { const [d, m, a] = String(f).split('/'); return `${a}-${m}-${d}`; };

async function facturasDelRango(r) {
  const filas = await db('comprobantes').where({ cod_doc: '01' }).select('id', 'fecha_emision', 'secuencial');
  return filas
    .filter((c) => { const k = claveEmision(c.fecha_emision); return k >= r.desde && k <= r.hasta; })
    .sort((a, b) => (claveEmision(a.fecha_emision) + a.secuencial).localeCompare(claveEmision(b.fecha_emision) + b.secuencial))
    .map((c) => c.id);
}

function carpeta(c) {
  const [d, m, a] = String(c.fecha_emision).split('/');
  const raiz = Number(c.ambiente) === 2 ? '' : 'PRUEBAS (sin validez tributaria)/';
  return `${raiz}${a}/${m}-${MESES[+m - 1]}/${d}/`;
}

/** Escribe el .zip en `salida` (respuesta HTTP). Devuelve cuántas facturas incluyó. */
async function enviarZipFacturas(ids, salida) {
  const zip = archiver('zip', { zlib: { level: 6 } });
  let error = null;
  zip.on('warning', (e) => { if (e.code !== 'ENOENT') error = e; });
  zip.on('error', (e) => { error = e; });
  zip.pipe(salida);
  const negocio = await datosNegocio();
  const resumen = ['Fecha;Número;Cliente;RUC/C.I.;Total;Estado SRI;Número de autorización'];
  for (let i = 0; i < ids.length && !error; i += LOTE) {
    const filas = await db('comprobantes').whereIn('id', ids.slice(i, i + LOTE));
    filas.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    for (const c of filas) {
      const numero = `${c.estab}-${c.pto_emi}-${c.secuencial}`;
      const autorizada = c.estado === 'AUTORIZADO';
      const sufijo = autorizada ? '' : `-${c.estado}`;
      const dir = carpeta(c);
      zip.append(await generarRide(c, { contacto: negocio }), { name: `${dir}FACTURA-${numero}${sufijo}.pdf` });
      const xml = c.xml_autorizado || c.xml_firmado;
      if (xml) zip.append(xml, { name: `${dir}FACTURA-${numero}${autorizada ? '' : '-sin-autorizar'}.xml` });
      resumen.push([c.fecha_emision, numero, `"${String(c.comprador_razon).replace(/"/g, '""')}"`, c.comprador_id,
        Number(c.importe_total).toFixed(2), c.estado, c.numero_autorizacion || ''].join(';'));
    }
  }
  if (error) throw error;
  zip.append('﻿' + resumen.join('\r\n'), { name: 'resumen-facturas.csv' });
  zip.append([
    'Archivo de facturas electrónicas',
    '',
    'Cada factura tiene su PDF (RIDE, representación impresa) y su XML.',
    'El XML AUTORIZADO es el comprobante electrónico válido: consérvalo durante el plazo',
    'que exige la normativa tributaria (consulta a tu contador).',
    'Las facturas que no dicen AUTORIZADO en el nombre del archivo todavía no tienen autorización del SRI.',
    'La carpeta "PRUEBAS" contiene facturas del ambiente de pruebas, que no tienen validez tributaria.',
  ].join('\r\n'), { name: 'LEEME.txt' });
  await zip.finalize();
  return ids.length;
}

module.exports = { rango, facturasDelRango, enviarZipFacturas };
