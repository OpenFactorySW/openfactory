import { isAbsolute, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import type { Knex } from '@openfactory/core';
import type { ConnectionInfo, Driver } from './common.ts';
import type { ForeignKey, RawColumn, RawTable } from '../types.ts';

type Row = Record<string, unknown>;

/** Carpeta de bases SQLite de servicios (storage/databases, como DreamFactory). */
export function sqliteStorage(): string {
  return resolve(process.env.DF_SQLITE_STORAGE || './storage/databases');
}

function rows(r: unknown): Row[] { return Array.isArray(r) ? (r as Row[]) : []; }
const q = (s: string) => `"${s.replace(/"/g, '""')}"`;

export const sqliteDriver: Driver = {
  name: 'sqlite',
  nativeBoolean: false,
  supportsRoutines: false,

  knexConfig(c: ConnectionInfo) {
    const db = c.database || 'db.sqlite';
    const file = db === ':memory:' ? db : isAbsolute(db) ? db : resolve(sqliteStorage(), db);
    if (file !== ':memory:') mkdirSync(resolve(file, '..'), { recursive: true });
    return {
      client: 'better-sqlite3',
      connection: { filename: file },
      useNullAsDefault: true,
      pool: {
        min: 1, max: 1,
        afterCreate: (conn: { pragma: (s: string) => void }, done: (e: Error | null, c: unknown) => void) => {
          conn.pragma('foreign_keys = ON');
          done(null, conn);
        },
      },
    };
  },

  defaultSchema() { return ''; },

  async listTables(db) {
    const r = await db.raw("SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY rowid");
    return rows(r).map((t): RawTable => ({ name: String(t.name), isView: t.type === 'view' }));
  },

  async columns(db, _schema, table) {
    const info = rows(await db.raw(`PRAGMA table_info(${q(table)})`));
    const idx = rows(await db.raw(`PRAGMA index_list(${q(table)})`));
    const uniqueCols = new Set<string>();
    const indexCols = new Set<string>();
    for (const i of idx) {
      const cols = rows(await db.raw(`PRAGMA index_info(${q(String(i.name))})`));
      if (cols.length !== 1) continue;
      const col = String(cols[0].name);
      if (Number(i.unique) === 1 && i.origin !== 'pk') uniqueCols.add(col);
      else if (Number(i.unique) !== 1) indexCols.add(col);
    }
    const sql = String((await db('sqlite_master').where({ name: table }).first())?.sql ?? '');
    const pkCount = info.filter((c) => Number(c.pk) > 0).length;
    return info.map((c): RawColumn => {
      const dbType = String(c.type || '').toLowerCase();
      const isPk = Number(c.pk) > 0;
      // Una columna INTEGER PRIMARY KEY es alias del rowid: se autoincrementa.
      const auto = isPk && pkCount === 1 && dbType === 'integer';
      void sql;
      return {
        name: String(c.name), dbType, allowNull: Number(c.notnull) === 0 && !isPk, default: c.dflt_value ?? null,
        isPrimaryKey: isPk, isUnique: uniqueCols.has(String(c.name)), isIndex: indexCols.has(String(c.name)), autoIncrement: auto,
      };
    });
  },

  async foreignKeys(db, _schema, tables) {
    const out: ForeignKey[] = [];
    for (const t of tables) {
      const fks = rows(await db.raw(`PRAGMA foreign_key_list(${q(t)})`));
      for (const f of fks) {
        out.push({
          table: t, column: String(f.from), refTable: String(f.table), refColumn: String(f.to ?? 'id'),
          onUpdate: (f.on_update as string) ?? null, onDelete: (f.on_delete as string) ?? null,
        });
      }
    }
    return out;
  },
};
