import type { Knex } from 'knex';
import { SYSTEM_SCHEMA } from '../src/schema-meta.ts';

export type CreateTable = (name: string, build: (t: Knex.CreateTableBuilder) => void) => Promise<void>;

/**
 * Para migrar sobre una base de DreamFactory existente: devuelve un createTable que omite las tablas que ya
 * están. Antes de crear nada comprueba que las existentes tengan las columnas de DreamFactory 2.14.2; así no se
 * toma por buena una tabla "user" de otra aplicación ni una versión más antigua de DreamFactory.
 */
export async function missingTableCreator(knex: Knex, tables: readonly string[]): Promise<CreateTable> {
  const existing = new Set<string>();
  const missing: string[] = [];
  for (const table of tables) {
    if (!(await knex.schema.hasTable(table))) continue;
    existing.add(table);
    const have = new Set(Object.keys(await knex(table).columnInfo()));
    for (const c of SYSTEM_SCHEMA[table].columns) if (!have.has(c.name)) missing.push(`${table}.${c.name}`);
  }
  if (missing.length) {
    const shown = missing.slice(0, 10).join(', ') + (missing.length > 10 ? ` and ${missing.length - 10} more` : '');
    throw new Error('The system database already has tables that do not match DreamFactory 2.14.2. '
      + `Missing columns: ${shown}. Nothing was changed. If it is a DreamFactory database, upgrade it to 2.14.2 first; `
      + 'otherwise use an empty database.');
  }
  return async (name, build) => { if (!existing.has(name)) await knex.schema.createTable(name, build); };
}
