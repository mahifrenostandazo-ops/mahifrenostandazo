'use strict';
// Configuración central. Todos los secretos vienen de variables de entorno (.env en local,
// panel del hosting en producción). Nunca se envían al navegador.
const path = require('path');
const os = require('os');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const env = process.env;
const isTest = env.NODE_ENV === 'test';

function required(name, fallbackForDev) {
  const v = env[name];
  if (v) return v;
  if (env.NODE_ENV === 'production') throw new Error(`Falta la variable de entorno ${name}`);
  return fallbackForDev;
}

module.exports = {
  isProd: env.NODE_ENV === 'production',
  isTest,
  port: Number(env.PORT || 3000),
  // PostgreSQL en producción (DATABASE_URL). SQLite local para desarrollo y pruebas.
  databaseUrl: env.DATABASE_URL || '',
  sqliteFile: isTest ? ':memory:' : (env.SQLITE_FILE || path.join(__dirname, '..', 'data', 'mahifrenos.sqlite')),
  jwtSecret: required('JWT_SECRET', 'dev-only-jwt-secret-cambiar'),
  jwtHours: Number(env.JWT_HOURS || 10),
  // Clave maestra (32 bytes en hex o base64) para cifrar el certificado .p12 y su contraseña en la BD.
  masterKey: required('MASTER_KEY', 'dev-only-master-key-cambiar-0123456789'),
  // Contraseña inicial del usuario "admin" (solo se usa si no existe ningún usuario).
  adminInitialPassword: env.ADMIN_INITIAL_PASSWORD || '',
  corsOrigin: env.CORS_ORIGIN || '',
  // Carpeta donde se guarda solo el Excel de ventas. En la computadora del negocio, por defecto
  // Documentos\Mahifrenos\Ventas; en la nube queda desactivado salvo que se defina CARPETA_EXCEL.
  carpetaExcel: isTest ? '' : (env.CARPETA_EXCEL || (env.NODE_ENV === 'production' ? '' : path.join(os.homedir(), 'Documents', 'Mahifrenos', 'Ventas'))),
  sri: {
    // Tiempo de espera entre recepción RECIBIDA y consulta de autorización (ficha técnica 7.4: parametrizable).
    esperaAutorizacionMs: Number(env.SRI_ESPERA_AUTORIZACION_MS || 3000),
    timeoutMs: Number(env.SRI_TIMEOUT_MS || 30000),
    maxIntentos: Number(env.SRI_MAX_INTENTOS || 30),
    workerIntervalMs: Number(env.SRI_WORKER_INTERVAL_MS || 60000),
    // Límite vigente de venta a consumidor final (USD). Configurable por si cambia la normativa.
    limiteConsumidorFinal: Number(env.SRI_LIMITE_CONSUMIDOR_FINAL || 50),
  },
  smtp: {
    host: env.SMTP_HOST || '',
    port: Number(env.SMTP_PORT || 587),
    secure: env.SMTP_SECURE === 'true',
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.SMTP_FROM || '',
  },
};
