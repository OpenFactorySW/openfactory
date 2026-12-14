// Tabla de la caché "database" (como el store database de Laravel). La usa el modo cluster
// para compartir la caché y la lista negra de JWT entre procesos cuando no hay Redis.
import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('of_cache')) return;
  await knex.schema.createTable('of_cache', (t) => {
    t.string('key', 255).primary();
    t.text('value', 'mediumtext');
    t.bigInteger('expiration').notNullable().defaultTo(0).index();
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('of_cache');
}
