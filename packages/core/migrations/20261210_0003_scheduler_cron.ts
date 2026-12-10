// Programación por días y hora para las tareas programadas: columnas opcionales cron y timezone.
// Con cron vacío la tarea usa frequency, como en DreamFactory, así que los datos de DF siguen sirviendo.
import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  const hasCron = await knex.schema.hasColumn('scheduler_tasks', 'cron');
  const hasTz = await knex.schema.hasColumn('scheduler_tasks', 'timezone');
  if (hasCron && hasTz) return;
  await knex.schema.alterTable('scheduler_tasks', (t) => {
    if (!hasCron) t.string('cron', 100).nullable();
    if (!hasTz) t.string('timezone', 64).nullable();
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('scheduler_tasks', (t) => { t.dropColumn('cron'); t.dropColumn('timezone'); });
}
