// Reglas de borrado de la base de sistema en SQL Server. Este motor rechaza varias rutas cascade/set null
// hacia la misma tabla (error 1785), así que sus llaves foráneas son NO ACTION y un trigger INSTEAD OF DELETE
// en cada tabla referenciada hace lo que en los demás motores hace la llave. En ellos no cambia nada.
import type { Knex } from 'knex';
import { SYSTEM_SCHEMA } from '../src/schema-meta.ts';
import { SYSTEM_TABLES } from './20261208_0001_system_schema.ts';

interface Rule { table: string; column: string; action: 'CASCADE' | 'SET NULL' }

/** Llaves de scheduler_tasks que en SQL Server son NO ACTION (ver 20261210_0002_scheduler). */
const SCHEDULER_RULES: Record<string, string[]> = { app: ['app_id'], user: ['user_id', 'created_by_id', 'last_modified_by_id'] };

/** Lo que hay que hacer en otras tablas al borrar filas de cada tabla referenciada. */
export function deleteRules(): Map<string, Rule[]> {
  const out = new Map<string, Rule[]>();
  const add = (parent: string, rule: Rule) => { const l = out.get(parent); if (l) l.push(rule); else out.set(parent, [rule]); };
  for (const table of SYSTEM_TABLES) {
    for (const fk of SYSTEM_SCHEMA[table].foreignKeys) {
      const action = fk.onDelete.toUpperCase();
      if (action === 'CASCADE' || action === 'SET NULL') add(fk.refTable, { table, column: fk.column, action });
    }
  }
  for (const [parent, columns] of Object.entries(SCHEDULER_RULES)) {
    for (const column of columns) add(parent, { table: 'scheduler_tasks', column, action: 'SET NULL' });
  }
  return out;
}

const isMssql = (knex: Knex) => knex.client.config?.client === 'mssql';

export async function up(knex: Knex): Promise<void> {
  if (!isMssql(knex)) return;
  for (const [parent, rules] of deleteRules()) {
    // Una tabla creada por DreamFactory puede tener llaves con cascada propia, y SQL Server no admite ahí este trigger.
    const own = (await knex.raw(
      'SELECT COUNT(*) AS n FROM sys.foreign_keys WHERE parent_object_id = OBJECT_ID(?) AND delete_referential_action <> 0', [`[${parent}]`],
    )) as { n: number }[];
    if (Number(own[0]?.n)) continue;
    const steps = rules.map((r) => (r.action === 'CASCADE'
      ? `DELETE FROM [${r.table}] WHERE [${r.column}] IN (SELECT [id] FROM deleted);`
      : `UPDATE [${r.table}] SET [${r.column}] = NULL WHERE [${r.column}] IN (SELECT [id] FROM deleted);`));
    await knex.raw(`CREATE TRIGGER [of_${parent}_delete] ON [${parent}] INSTEAD OF DELETE AS
BEGIN
  SET NOCOUNT ON;
  ${steps.join('\n  ')}
  DELETE FROM [${parent}] WHERE [id] IN (SELECT [id] FROM deleted);
END`);
  }
}

export async function down(knex: Knex): Promise<void> {
  if (!isMssql(knex)) return;
  for (const parent of deleteRules().keys()) await knex.raw(`DROP TRIGGER IF EXISTS [of_${parent}_delete]`);
}
