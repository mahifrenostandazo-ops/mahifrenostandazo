'use strict';
// Respaldo completo de la base de datos a un archivo JSON (funciona con PostgreSQL y SQLite).
// Uso:  npm run respaldo            -> crea backups/respaldo-AAAA-MM-DD-HHMM.json
// Contiene datos tributarios y personales: guárdalo en un lugar seguro y cifrado.
// El certificado y su contraseña van cifrados con MASTER_KEY (no se exportan en claro).
const fs = require('fs');
const path = require('path');
const { db, migrate } = require('../src/db');

const TABLAS = ['usuarios', 'auditoria', 'emisor', 'establecimientos', 'puntos_emision', 'secuenciales', 'comprobantes', 'sri_log', 'app_state'];

(async () => {
  await migrate();
  const salida = { generado: new Date().toISOString(), tablas: {} };
  for (const t of TABLAS) salida.tablas[t] = await db(t).select();
  const dir = path.join(__dirname, '..', '..', 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const archivo = path.join(dir, `respaldo-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`);
  fs.writeFileSync(archivo, JSON.stringify(salida));
  console.log('Respaldo creado:', archivo);
  await db.destroy();
})().catch((e) => { console.error('Error en el respaldo:', e.message); process.exit(1); });
