'use strict';
// Guarda el Excel de ventas automáticamente en una carpeta de la computadora donde corre
// el sistema: "ventas.xlsx" (siempre al día) y una copia por día en "historial".
// Se actualiza unos segundos después de cada cambio (venta, proforma, anulación) y cada
// 10 minutos (para estados del SRI que cambian solos y para el cambio de día).
const fs = require('fs');
const path = require('path');
const { db } = require('../db');
const config = require('../config');
const { generarExcelVentas } = require('./excelVentas');

const ESPERA_MS = 5000;
const REPASO_MS = 10 * 60000;
const REINTENTO_MS = 60000;

const estado = { ultima: null, error: '', guardando: false, pendiente: false };
let temporizador = null;
let reintento = null;

/** Arma el Excel con los datos guardados (lo usan la descarga y el guardado automático). */
async function excelDesdeBase() {
  const fila = await db('app_state').where({ id: 1 }).first();
  const datos = fila ? JSON.parse(fila.data || '{}') : {};
  const docs = datos.docs || [];
  const refs = docs.filter((d) => d.fe).map((d) => d.id);
  const estadosSri = new Map();
  for (let i = 0; i < refs.length; i += 500) {
    const filas = await db('comprobantes').whereIn('ref_local', refs.slice(i, i + 500)).select('ref_local', 'estado');
    for (const c of filas) estadosSri.set(c.ref_local, c.estado);
  }
  return { xlsx: await generarExcelVentas(docs, estadosSri, { negocio: datos.config?.name }), total: docs.length };
}

const hoyEcuador = () => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);

// Escribe en un archivo temporal y lo renombra: nunca queda un Excel a medio escribir.
function escribirSeguro(destino, contenido) {
  const tmp = `${destino}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, contenido);
  try {
    fs.renameSync(tmp, destino);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* ya no existe */ }
    throw e;
  }
}

async function guardarAhora() {
  const carpeta = config.carpetaExcel;
  if (!carpeta) return;
  if (estado.guardando) { estado.pendiente = true; return; }
  estado.guardando = true;
  try {
    const { xlsx } = await excelDesdeBase();
    fs.mkdirSync(path.join(carpeta, 'historial'), { recursive: true });
    const errores = [];
    for (const archivo of [path.join(carpeta, 'ventas.xlsx'), path.join(carpeta, 'historial', `ventas-${hoyEcuador()}.xlsx`)]) {
      try {
        escribirSeguro(archivo, xlsx);
      } catch (e) {
        errores.push(['EBUSY', 'EPERM', 'EACCES'].includes(e.code)
          ? `${path.basename(archivo)} está abierto en Excel; se actualizará solo cuando lo cierres.`
          : `${path.basename(archivo)}: ${e.message}`);
      }
    }
    estado.error = errores.join(' ');
    if (errores.length < 2) estado.ultima = new Date().toISOString();
  } catch (e) {
    estado.error = `No se pudo guardar el Excel: ${e.message}`;
  } finally {
    estado.guardando = false;
  }
  if (estado.error) {
    console.warn('[Excel automático]', estado.error);
    clearTimeout(reintento);
    reintento = setTimeout(() => programar(0), REINTENTO_MS);
    reintento.unref?.();
  }
  if (estado.pendiente) { estado.pendiente = false; programar(); }
}

/** Pide guardar el Excel; varios cambios seguidos se juntan en un solo guardado. */
function programar(esperaMs = ESPERA_MS) {
  if (!config.carpetaExcel) return;
  clearTimeout(temporizador);
  temporizador = setTimeout(() => { guardarAhora().catch(() => {}); }, esperaMs);
  temporizador.unref?.();
}

function iniciar() {
  if (!config.carpetaExcel) return;
  console.log(`Excel de ventas automático en: ${path.join(config.carpetaExcel, 'ventas.xlsx')}`);
  programar(2000);
  setInterval(() => programar(0), REPASO_MS).unref?.();
}

function info() {
  return {
    activo: !!config.carpetaExcel,
    carpeta: config.carpetaExcel || '',
    archivo: config.carpetaExcel ? path.join(config.carpetaExcel, 'ventas.xlsx') : '',
    ultima: estado.ultima,
    error: estado.error,
  };
}

module.exports = { excelDesdeBase, guardarAhora, programar, iniciar, info };
