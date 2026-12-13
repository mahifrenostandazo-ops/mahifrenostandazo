'use strict';
const path = require('path');
const fs = require('fs');
const knexLib = require('knex');
const config = require('./config');

function createDb() {
  if (config.databaseUrl) {
    return knexLib({
      client: 'pg',
      connection: {
        connectionString: config.databaseUrl,
        ssl: config.databaseUrl.includes('sslmode=disable') ? false : { rejectUnauthorized: false },
      },
      pool: { min: 0, max: 10 },
    });
  }
  if (config.sqliteFile !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(config.sqliteFile)), { recursive: true });
  return knexLib({
    client: 'better-sqlite3',
    connection: { filename: config.sqliteFile },
    useNullAsDefault: true,
    pool: {
      min: 1, max: 1,
      afterCreate: (conn, done) => { conn.pragma('journal_mode = WAL'); conn.pragma('foreign_keys = ON'); done(); },
    },
  });
}

const db = createDb();

async function migrate() {
  await db.migrate.latest({ directory: path.join(__dirname, 'migrations'), loadExtensions: ['.js'] });
}

module.exports = { db, migrate };
