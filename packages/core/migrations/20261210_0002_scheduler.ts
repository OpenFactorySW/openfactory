// Tablas del scheduler de DreamFactory (df-scheduler, Apache-2.0): scheduler_tasks, task_log y task_run,
// con las mismas columnas, tipos y llaves que sus migraciones (incluida la identidad "run as").
import type { Knex } from 'knex';

export const SCHEDULER_TABLES = ['scheduler_tasks', 'task_log', 'task_run'] as const;

export async function up(knex: Knex): Promise<void> {
  // sqlsrv no acepta varias rutas cascade/set null hacia la misma tabla.
  const setNull = knex.client.config?.client === 'mssql' ? 'NO ACTION' : 'SET NULL';
  if (!(await knex.schema.hasTable('scheduler_tasks'))) {
    await knex.schema.createTable('scheduler_tasks', (t) => {
      t.increments('id');
      t.string('name', 64).notNullable().unique();
      t.string('description', 255).nullable();
      t.boolean('is_active').notNullable().defaultTo(false);
      t.integer('service_id').unsigned().notNullable().references('id').inTable('service').onDelete('CASCADE');
      t.integer('app_id').unsigned().nullable().references('id').inTable('app').onDelete(setNull);
      t.integer('user_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
      t.string('component', 255).nullable();
      t.integer('verb_mask').unsigned().notNullable().defaultTo(1);
      t.integer('frequency').nullable().defaultTo(5);
      t.text('payload', 'mediumtext').nullable();
      t.timestamp('created_date', { useTz: false }).nullable();
      t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
      t.integer('created_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
      t.integer('last_modified_by_id').unsigned().nullable().references('id').inTable('user').onDelete(setNull);
    });
  }
  if (!(await knex.schema.hasTable('task_log'))) {
    await knex.schema.createTable('task_log', (t) => {
      t.integer('task_id').unsigned().notNullable().primary().references('id').inTable('scheduler_tasks').onDelete('CASCADE');
      t.integer('status_code').unsigned().notNullable().defaultTo(500);
      t.text('content', 'mediumtext').nullable();
      t.timestamp('created_date', { useTz: false }).nullable();
      t.timestamp('last_modified_date', { useTz: false }).notNullable().defaultTo(knex.fn.now());
    });
  }
  if (!(await knex.schema.hasTable('task_run'))) {
    await knex.schema.createTable('task_run', (t) => {
      t.increments('id');
      t.integer('task_id').unsigned().notNullable().references('id').inTable('scheduler_tasks').onDelete('CASCADE');
      t.timestamp('started_at', { useTz: false }).nullable();
      t.timestamp('finished_at', { useTz: false }).nullable();
      t.integer('status_code').unsigned().nullable();
      t.text('output', 'mediumtext').nullable();
      t.index(['task_id', 'id']);
    });
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('task_run');
  await knex.schema.dropTableIfExists('task_log');
  await knex.schema.dropTableIfExists('scheduler_tasks');
}
