'use strict';

exports.up = async (knex) => {
  await knex.schema.createTable('usuarios', (t) => {
    t.increments('id');
    t.string('nombre', 120).notNullable();
    t.string('usuario', 60).notNullable().unique();
    t.string('password_hash', 200).notNullable();
    t.string('rol', 30).notNullable(); // Administrador | Vendedor
    t.boolean('activo').notNullable().defaultTo(true);
    t.integer('intentos_fallidos').notNullable().defaultTo(0);
    t.timestamp('bloqueado_hasta').nullable();
    t.timestamps(true, true);
  });

  await knex.schema.createTable('auditoria', (t) => {
    t.increments('id');
    t.timestamp('fecha').notNullable().defaultTo(knex.fn.now());
    t.integer('usuario_id').nullable();
    t.string('usuario_nombre', 120);
    t.string('accion', 80).notNullable();
    t.text('detalle');
    t.string('ip', 64);
    t.index(['fecha']);
  });

  // Datos del contribuyente emisor (una sola fila, id = 1).
  await knex.schema.createTable('emisor', (t) => {
    t.integer('id').primary();
    t.string('ruc', 13);
    t.string('razon_social', 300);
    t.string('nombre_comercial', 300);
    t.string('dir_matriz', 300);
    t.boolean('obligado_contabilidad').notNullable().defaultTo(false);
    t.string('contribuyente_especial', 13); // número de resolución, si aplica
    t.string('agente_retencion', 8); // número de resolución, si aplica
    t.string('regimen', 30).notNullable().defaultTo('GENERAL'); // GENERAL | RIMPE_EMPRENDEDOR | RIMPE_NEGOCIO_POPULAR
    t.integer('ambiente').notNullable().defaultTo(1); // 1 pruebas, 2 producción (ficha técnica, tabla 4)
    t.text('cert_p12_enc'); // .p12 cifrado AES-256-GCM
    t.text('cert_pass_enc'); // contraseña cifrada AES-256-GCM
    t.text('cert_info'); // JSON: titular, emisor, vigencia (sin secretos)
    t.timestamps(true, true);
  });

  await knex.schema.createTable('establecimientos', (t) => {
    t.increments('id');
    t.string('codigo', 3).notNullable().unique();
    t.string('direccion', 300).notNullable();
    t.string('nombre_comercial', 300);
    t.boolean('activo').notNullable().defaultTo(true);
  });

  await knex.schema.createTable('puntos_emision', (t) => {
    t.increments('id');
    t.integer('establecimiento_id').notNullable().references('id').inTable('establecimientos');
    t.string('codigo', 3).notNullable();
    t.string('descripcion', 120);
    t.boolean('activo').notNullable().defaultTo(true);
    t.unique(['establecimiento_id', 'codigo']);
  });

  // Siguiente secuencial por punto de emisión, tipo de comprobante y ambiente.
  await knex.schema.createTable('secuenciales', (t) => {
    t.integer('punto_emision_id').notNullable().references('id').inTable('puntos_emision');
    t.string('cod_doc', 2).notNullable();
    t.integer('ambiente').notNullable();
    t.bigInteger('siguiente').notNullable().defaultTo(1);
    t.primary(['punto_emision_id', 'cod_doc', 'ambiente']);
  });

  await knex.schema.createTable('comprobantes', (t) => {
    t.increments('id');
    t.string('cod_doc', 2).notNullable();
    t.integer('ambiente').notNullable();
    t.string('estab', 3).notNullable();
    t.string('pto_emi', 3).notNullable();
    t.string('secuencial', 9).notNullable();
    t.string('clave_acceso', 49).notNullable().unique();
    t.string('fecha_emision', 10).notNullable(); // dd/mm/aaaa
    t.string('comprador_tipo_id', 2).notNullable();
    t.string('comprador_id', 20).notNullable();
    t.string('comprador_razon', 300).notNullable();
    t.string('comprador_email', 300);
    t.decimal('total_sin_impuestos', 14, 2).notNullable();
    t.decimal('total_descuento', 14, 2).notNullable();
    t.decimal('total_iva', 14, 2).notNullable();
    t.decimal('importe_total', 14, 2).notNullable();
    t.text('datos').notNullable(); // JSON con el comprobante normalizado (para reconstruir el XML)
    t.text('xml_firmado');
    t.text('xml_autorizado');
    // FIRMADO | RECIBIDA | DEVUELTA | EN_PROCESO | AUTORIZADO | NO_AUTORIZADO | ERROR_ENVIO
    t.string('estado', 20).notNullable();
    t.string('numero_autorizacion', 49);
    t.string('fecha_autorizacion', 40);
    t.text('mensajes'); // JSON de los mensajes devueltos por el SRI
    t.integer('intentos').notNullable().defaultTo(0);
    t.timestamp('proximo_intento').nullable();
    t.string('idempotency_key', 64).unique();
    t.string('ref_local', 64); // id del documento en el módulo de ventas
    t.integer('usuario_id');
    t.timestamp('email_enviado_at').nullable();
    t.timestamps(true, true);
    t.unique(['cod_doc', 'ambiente', 'estab', 'pto_emi', 'secuencial']);
    t.index(['estado']);
  });

  // Historial de cada llamada al SRI (logs de integración).
  await knex.schema.createTable('sri_log', (t) => {
    t.increments('id');
    t.timestamp('fecha').notNullable().defaultTo(knex.fn.now());
    t.integer('comprobante_id');
    t.string('operacion', 30).notNullable(); // recepcion | autorizacion | error
    t.string('resultado', 40);
    t.text('detalle');
    t.index(['comprobante_id']);
  });

  // Estado de los módulos existentes (productos, inventario, clientes, caja, proformas...).
  // Se guarda como documento versionado para no romper el funcionamiento actual.
  await knex.schema.createTable('app_state', (t) => {
    t.integer('id').primary();
    t.text('data').notNullable();
    t.integer('version').notNullable().defaultTo(1);
    t.timestamp('updated_at').notNullable().defaultTo(knex.fn.now());
  });
};

exports.down = async (knex) => {
  for (const t of ['app_state', 'sri_log', 'comprobantes', 'secuenciales', 'puntos_emision', 'establecimientos', 'emisor', 'auditoria', 'usuarios']) {
    await knex.schema.dropTableIfExists(t);
  }
};
