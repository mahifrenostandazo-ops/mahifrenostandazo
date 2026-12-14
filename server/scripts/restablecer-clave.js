'use strict';
// Restablece la contraseña de un usuario directamente en la base de datos.
// Solo se puede usar desde la computadora o servidor donde corre el sistema.
// Uso:  npm.cmd run restablecer-clave            (usuario admin)
//       npm.cmd run restablecer-clave -- vendedor (otro usuario)
const readline = require('readline');
const bcrypt = require('bcryptjs');
const { db, migrate } = require('../src/db');

function preguntarOculto(texto) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(texto)) rl.output.write(s); else if (s !== '\r\n' && s !== '\n') rl.output.write('*'); };
    rl.question(texto, (r) => { rl.close(); process.stdout.write('\n'); resolve(r); });
  });
}

(async () => {
  await migrate();
  const usuario = String(process.argv[2] || 'admin').trim().toLowerCase();
  const u = await db('usuarios').where({ usuario }).first();
  if (!u) throw new Error(`No existe el usuario "${usuario}"`);
  const p1 = process.env.NUEVA_CLAVE || await preguntarOculto(`Nueva contraseña para "${usuario}": `);
  const p2 = process.env.NUEVA_CLAVE || await preguntarOculto('Repite la nueva contraseña: ');
  if (p1 !== p2) throw new Error('Las contraseñas no coinciden');
  if (p1.length < 8 || !/[A-Za-z]/.test(p1) || !/\d/.test(p1)) throw new Error('Debe tener al menos 8 caracteres, con letras y números');
  await db('usuarios').where({ id: u.id }).update({
    password_hash: await bcrypt.hash(p1, 12), intentos_fallidos: 0, bloqueado_hasta: null, activo: true, updated_at: new Date(),
  });
  await db('auditoria').insert({ usuario_nombre: 'consola del servidor', accion: 'CLAVE_RESTABLECIDA', detalle: usuario });
  console.log(`Listo: contraseña de "${usuario}" restablecida y usuario desbloqueado.`);
  await db.destroy();
})().catch(async (e) => { console.error('Error:', e.message); await db.destroy(); process.exit(1); });
