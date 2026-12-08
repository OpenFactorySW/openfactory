import knexFactory, { type Knex } from 'knex';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { DatabaseConfig } from './config.ts';

/** Crea la conexión Knex para la BD de sistema. */
export function createDb(cfg: DatabaseConfig): Knex {
  switch (cfg.client) {
    case 'sqlite': {
      const file = cfg.database === ':memory:' ? ':memory:' : resolve(cfg.database);
      if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
      return knexFactory({
        client: 'better-sqlite3',
        connection: { filename: file },
        useNullAsDefault: true,
        pool: {
          afterCreate: (conn: { pragma: (s: string) => void }, done: (err: Error | null, conn: unknown) => void) => {
            conn.pragma('foreign_keys = ON');
            done(null, conn);
          },
        },
      });
    }
    case 'mysql':
      return knexFactory({ client: 'mysql2', connection: { host: cfg.host, port: cfg.port ?? 3306, user: cfg.user, password: cfg.password, database: cfg.database, dateStrings: true } });
    case 'pgsql':
      return knexFactory({ client: 'pg', connection: { host: cfg.host, port: cfg.port ?? 5432, user: cfg.user, password: cfg.password, database: cfg.database } });
    case 'sqlsrv':
      return knexFactory({ client: 'mssql', connection: { server: cfg.host, port: cfg.port ?? 1433, user: cfg.user, password: cfg.password, database: cfg.database } as Knex.MsSqlConnectionConfig });
    case 'oracle':
      return knexFactory({ client: 'oracledb', connection: { connectString: `${cfg.host}:${cfg.port ?? 1521}/${cfg.database}`, user: cfg.user, password: cfg.password } });
    default:
      throw new Error(`DB_CONNECTION no soportado: ${String(cfg.client)}`);
  }
}

/** Fecha en el formato que guarda y devuelve DreamFactory: "YYYY-MM-DD HH:MM:SS" en UTC. */
export function nowString(d = new Date()): string {
  return d.toISOString().slice(0, 19).replace('T', ' ');
}
