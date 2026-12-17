'use strict';
// Autenticación, usuarios, auditoría y estado de los módulos existentes.
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const { db } = require('../db');
const { firmarToken, requerirSesion, soloAdmin } = require('../auth');
const { auditar } = require('../auditoria');
const excelAuto = require('../reportes/excelAuto');

const r = express.Router();
const ROLES = ['Administrador', 'Vendedor'];
const passwordSegura = (p) => typeof p === 'string' && p.length >= 8 && /[A-Za-z]/.test(p) && /\d/.test(p);
const publico = (u) => ({ id: u.id, nombre: u.nombre, usuario: u.usuario, rol: u.rol, activo: !!u.activo });

const limiteLogin = rateLimit({ windowMs: 15 * 60000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Demasiados intentos, espera unos minutos' } });

r.post('/auth/login', limiteLogin, async (req, res) => {
  const { usuario, password } = req.body || {};
  const u = await db('usuarios').where({ usuario: String(usuario || '').trim().toLowerCase() }).first();
  if (u?.bloqueado_hasta && new Date(u.bloqueado_hasta) > new Date()) return res.status(423).json({ error: 'Usuario bloqueado temporalmente por intentos fallidos' });
  const ok = u && u.activo && (await bcrypt.compare(String(password || ''), u.password_hash));
  if (!ok) {
    if (u) {
      const intentos = u.intentos_fallidos + 1;
      await db('usuarios').where({ id: u.id }).update({ intentos_fallidos: intentos, bloqueado_hasta: intentos >= 5 ? new Date(Date.now() + 15 * 60000) : null });
    }
    await auditar({ ip: req.ip }, 'LOGIN_FALLIDO', String(usuario || '').slice(0, 60));
    return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
  }
  await db('usuarios').where({ id: u.id }).update({ intentos_fallidos: 0, bloqueado_hasta: null });
  req.user = u;
  await auditar(req, 'LOGIN', 'Inició sesión');
  res.json({ token: firmarToken(u), usuario: publico(u) });
});

r.use(requerirSesion);

r.get('/auth/me', (req, res) => res.json({ usuario: req.user }));

r.post('/auth/cambiar-password', async (req, res) => {
  const { actual, nueva } = req.body || {};
  const u = await db('usuarios').where({ id: req.user.id }).first();
  if (!(await bcrypt.compare(String(actual || ''), u.password_hash))) return res.status(400).json({ error: 'La contraseña actual no es correcta' });
  if (!passwordSegura(nueva)) return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 8 caracteres, letras y números' });
  await db('usuarios').where({ id: u.id }).update({ password_hash: await bcrypt.hash(nueva, 12), updated_at: new Date() });
  await auditar(req, 'CAMBIO_PASSWORD', 'Cambió su contraseña');
  res.json({ ok: true });
});

// ---- Usuarios (solo administrador)
r.get('/usuarios', soloAdmin, async (req, res) => res.json((await db('usuarios').orderBy('id')).map(publico)));

r.post('/usuarios', soloAdmin, async (req, res) => {
  const { nombre, usuario, password, rol } = req.body || {};
  const login = String(usuario || '').trim().toLowerCase();
  if (!nombre || !/^[a-z0-9._-]{3,60}$/.test(login)) return res.status(400).json({ error: 'Nombre y usuario (3-60 letras/números) son obligatorios' });
  if (!ROLES.includes(rol)) return res.status(400).json({ error: 'Rol inválido' });
  if (!passwordSegura(password)) return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres, letras y números' });
  if (await db('usuarios').where({ usuario: login }).first()) return res.status(409).json({ error: 'Ese usuario ya existe' });
  await db('usuarios').insert({ nombre: String(nombre).slice(0, 120), usuario: login, rol, password_hash: await bcrypt.hash(password, 12) });
  await auditar(req, 'USUARIO_CREADO', `${login} (${rol})`);
  res.status(201).json({ ok: true });
});

r.put('/usuarios/:id', soloAdmin, async (req, res) => {
  const u = await db('usuarios').where({ id: req.params.id }).first();
  if (!u) return res.status(404).json({ error: 'Usuario no encontrado' });
  const { nombre, rol, password, activo } = req.body || {};
  const cambios = { updated_at: new Date() };
  if (nombre) cambios.nombre = String(nombre).slice(0, 120);
  if (rol) { if (!ROLES.includes(rol)) return res.status(400).json({ error: 'Rol inválido' }); cambios.rol = rol; }
  if (typeof activo === 'boolean') cambios.activo = activo;
  if (password) {
    if (!passwordSegura(password)) return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres, letras y números' });
    cambios.password_hash = await bcrypt.hash(password, 12);
  }
  if (u.id === req.user.id && (cambios.activo === false || (cambios.rol && cambios.rol !== 'Administrador'))) {
    return res.status(400).json({ error: 'No puedes desactivarte ni quitarte el rol de administrador' });
  }
  await db('usuarios').where({ id: u.id }).update(cambios);
  await auditar(req, 'USUARIO_EDITADO', `${u.usuario}${password ? ' (contraseña cambiada)' : ''}`);
  res.json({ ok: true });
});

// ---- Auditoría
r.get('/auditoria', soloAdmin, async (req, res) => res.json(await db('auditoria').orderBy('id', 'desc').limit(500)));
r.post('/auditoria', async (req, res) => {
  const texto = String(req.body?.texto || '').slice(0, 500);
  if (texto) await auditar(req, 'ACCION', texto);
  res.json({ ok: true });
});

// ---- Estado de los módulos existentes (productos, inventario, clientes, caja, proformas)
r.get('/estado', async (req, res) => {
  const fila = await db('app_state').where({ id: 1 }).first();
  res.json(fila ? { data: JSON.parse(fila.data), version: fila.version } : { data: null, version: 0 });
});

r.put('/estado', async (req, res) => {
  const { data, version } = req.body || {};
  if (!data || typeof data !== 'object') return res.status(400).json({ error: 'Datos inválidos' });
  // Nunca se guardan usuarios ni contraseñas en el estado compartido.
  const limpio = { ...data };
  delete limpio.users;
  const texto = JSON.stringify(limpio);
  const fila = await db('app_state').where({ id: 1 }).first();
  if (!fila) {
    await db('app_state').insert({ id: 1, data: texto, version: 1 });
    return res.json({ version: 1 });
  }
  const n = await db('app_state').where({ id: 1, version: Number(version) }).update({ data: texto, version: fila.version + 1, updated_at: new Date() });
  if (!n) return res.status(409).json({ error: 'Otro usuario modificó los datos. Se recargará la información.', version: fila.version });
  excelAuto.programar(); // actualiza el Excel de ventas guardado en la carpeta
  res.json({ version: fila.version + 1 });
});

module.exports = r;
