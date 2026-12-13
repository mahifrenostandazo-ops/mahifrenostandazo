'use strict';
const jwt = require('jsonwebtoken');
const config = require('./config');
const { db } = require('./db');

function firmarToken(u) {
  return jwt.sign({ sub: u.id, rol: u.rol, nombre: u.nombre }, config.jwtSecret, { expiresIn: `${config.jwtHours}h` });
}

async function requerirSesion(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'Sesión requerida' });
  try {
    const p = jwt.verify(token, config.jwtSecret);
    const u = await db('usuarios').where({ id: p.sub }).first();
    if (!u || !u.activo) return res.status(401).json({ error: 'Usuario inactivo' });
    req.user = { id: u.id, nombre: u.nombre, usuario: u.usuario, rol: u.rol };
    next();
  } catch {
    res.status(401).json({ error: 'Sesión expirada, vuelve a ingresar' });
  }
}

const requerirRol = (...roles) => (req, res, next) =>
  roles.includes(req.user?.rol) ? next() : res.status(403).json({ error: 'No tienes permiso para esta operación' });

const soloAdmin = requerirRol('Administrador');

module.exports = { firmarToken, requerirSesion, requerirRol, soloAdmin };
