'use strict';
// Fotos de los productos para el catálogo. Van en su propia tabla (no en el estado
// compartido) para que guardar una venta no tenga que enviar todas las imágenes.
exports.up = async (knex) => {
  await knex.schema.createTable('producto_fotos', (t) => {
    t.string('producto_id', 40).primary();
    t.string('mime', 20).notNullable();
    t.binary('datos').notNullable();
    t.timestamp('updated_at').defaultTo(knex.fn.now());
  });
};

exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('producto_fotos');
};
