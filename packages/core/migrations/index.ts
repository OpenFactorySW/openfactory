import type { Knex } from 'knex';
import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { readFileSync } from 'node:fs';
import * as m0001 from './20261208_0001_system_schema.ts';

const seedData = JSON.parse(readFileSync(new URL('./seed-data.json', import.meta.url), 'utf8')) as Record<string, Record<string, unknown>[]>;

/** Migraciones de la BD de sistema, en orden. */
const MIGRATIONS: Record<string, { up(k: Knex): Promise<void>; down(k: Knex): Promise<void> }> = {
  '20261208_0001_system_schema': m0001,
};

class Source implements Knex.MigrationSource<string> {
  async getMigrations(): Promise<string[]> { return Object.keys(MIGRATIONS); }
  getMigrationName(m: string): string { return m; }
  async getMigration(m: string): Promise<Knex.Migration> { return MIGRATIONS[m]; }
}

export async function migrate(db: Knex): Promise<string[]> {
  const [, log] = await db.migrate.latest({ migrationSource: new Source(), tableName: 'of_migrations' });
  return log as string[];
}

export async function rollbackAll(db: Knex): Promise<void> {
  await db.migrate.rollback({ migrationSource: new Source(), tableName: 'of_migrations' }, true);
}

function apiKey(name: string): string {
  // Igual que App::generateApiKey: sha256(hostname + nombre + time()).
  return createHash('sha256').update(hostname() + name + Math.floor(Date.now() / 1000) + Math.random()).digest('hex');
}

/**
 * Datos iniciales, los mismos que siembran los seeders de DreamFactory 2.14.2:
 * servicios system, api_docs, files, logs, db, email y user; apps admin, api_docs y file_manager;
 * plantillas de email de invitación, registro y reset.
 * Solo inserta lo que falta (por nombre), así que se puede correr varias veces.
 */
export async function seed(db: Knex): Promise<string[]> {
  const created: string[] = [];
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  for (const table of ['service', 'app', 'email_template'] as const) {
    for (const row of seedData[table]) {
      const exists = await db(table).where('name', row.name as string).first();
      if (exists) continue;
      const rec: Record<string, unknown> = { ...row, created_date: now, last_modified_date: now };
      if (table === 'app') rec.api_key = apiKey(String(row.name));
      if (table === 'service' && typeof rec.config !== 'string') rec.config = JSON.stringify(rec.config ?? []);
      await db(table).insert(rec);
      created.push(`${table}:${row.name}`);
    }
  }
  for (const row of seedData.system_config) {
    const exists = await db('system_config').where('service_id', row.service_id as number).first();
    if (!exists) { await db('system_config').insert(row); created.push('system_config'); }
  }
  return created;
}
