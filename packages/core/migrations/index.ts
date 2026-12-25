import type { Knex } from 'knex';
import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { readFileSync } from 'node:fs';
import * as m0001 from './20261208_0001_system_schema.ts';
import * as m0002 from './20261210_0002_scheduler.ts';
import * as m0003 from './20261210_0003_scheduler_cron.ts';
import * as m0004 from './20261214_0004_cache.ts';
import * as m0005 from './20261225_0005_sqlsrv_delete_rules.ts';
import { insertWithId, syncSequences } from '../src/keep-ids.ts';

const seedData = JSON.parse(readFileSync(new URL('./seed-data.json', import.meta.url), 'utf8')) as Record<string, Record<string, unknown>[]>;

/** Migraciones de la BD de sistema, en orden. */
const MIGRATIONS: Record<string, { up(k: Knex): Promise<void>; down(k: Knex): Promise<void> }> = {
  '20261208_0001_system_schema': m0001,
  '20261210_0002_scheduler': m0002,
  '20261210_0003_scheduler_cron': m0003,
  '20261214_0004_cache': m0004,
  '20261225_0005_sqlsrv_delete_rules': m0005,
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
 * Las apps incluidas (admin, api_docs, file_manager) traen su API key fija dentro del JavaScript
 * compilado, así que se siembran con la misma clave que usa DreamFactory.
 */
export const BUILTIN_APP_KEYS: Record<string, string> = {
  admin: '6498a8ad1beb9d84d63035c5d1120c007fad6de706734db9689f8996707e0f7d',
  api_docs: '36fda24fe5588fa4285ac6c6c2fdfbdb6b6bc9834699774c9bf777f706d05a88',
  file_manager: 'b5cb82af7b5d4130f36149f90aa2746782e59a872ac70454ac188743cb55b0ba',
};

/**
 * Datos iniciales, los mismos que siembran los seeders de DreamFactory 2.14.2:
 * servicios system, api_docs, files, logs, db, email y user; apps admin, api_docs y file_manager;
 * plantillas de email de invitación, registro y reset.
 * Solo inserta lo que falta (por nombre), así que se puede correr varias veces.
 */
export async function seed(db: Knex): Promise<string[]> {
  const created: string[] = [];
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  // Id real de cada registro inicial. En una base de DreamFactory existente puede no ser el de seed-data.json.
  const ids: Record<string, Map<number, number>> = { service: new Map(), app: new Map(), email_template: new Map() };
  const mapped = (table: string, id: unknown) => (id == null ? null : ids[table].get(Number(id)) ?? null);
  for (const table of ['service', 'app', 'email_template'] as const) {
    for (const row of seedData[table]) {
      const seedId = Number(row.id);
      const exists = await db(table).where('name', row.name as string).first();
      if (exists) {
        ids[table].set(seedId, Number(exists.id));
        // Corrige instalaciones sembradas antes con claves aleatorias.
        const fixed = table === 'app' ? BUILTIN_APP_KEYS[String(row.name)] : undefined;
        if (fixed && exists.api_key !== fixed) {
          await db('app').where('id', exists.id).update({ api_key: fixed });
          created.push(`app:${row.name} (api_key)`);
        }
        continue;
      }
      const rec: Record<string, unknown> = { ...row, created_date: now, last_modified_date: now };
      if (table === 'app') {
        rec.api_key = BUILTIN_APP_KEYS[String(row.name)] ?? apiKey(String(row.name));
        if (rec.storage_service_id != null) rec.storage_service_id = mapped('service', rec.storage_service_id);
      }
      if (table === 'service' && typeof rec.config !== 'string') rec.config = JSON.stringify(rec.config ?? []);
      // Si otro registro ya usa ese id, la base asigna uno nuevo.
      if (await db(table).where('id', seedId).first()) {
        delete rec.id;
        await syncSequences(db, [table]);
        await db(table).insert(rec);
      } else {
        await insertWithId(db, table, rec);
      }
      const saved = await db(table).where('name', row.name as string).first();
      ids[table].set(seedId, Number(saved.id));
      created.push(`${table}:${row.name}`);
    }
  }
  for (const table of ['system_config', 'sql_db_config', 'service_cache_config', 'file_service_config', 'user_config'] as const) {
    for (const row of seedData[table] ?? []) {
      const rec: Record<string, unknown> = { ...row };
      for (const col of Object.keys(rec)) {
        if (col.endsWith('service_id')) rec[col] = mapped('service', rec[col]);
        else if (col.endsWith('email_template_id')) rec[col] = mapped('email_template', rec[col]);
      }
      const svc = await db('service').where('id', rec.service_id as number).first();
      // Un servicio inicial que se cambió a otro tipo no usa esta configuración.
      if (!svc || svc.type !== seedData.service.find((s) => s.id === row.service_id)?.type) continue;
      if (await db(table).where('service_id', svc.id).first()) continue;
      await db(table).insert(rec);
      created.push(table);
    }
  }
  // Los datos iniciales llevan id fijo: en PostgreSQL, SQL Server y Oracle la secuencia no avanza sola y el
  // primer servicio, app o plantilla que se cree después chocaría con esos ids.
  await syncSequences(db, ['service', 'app', 'email_template']);
  return created;
}
