import { describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { deleteRules, up } from '../migrations/20261225_0005_sqlsrv_delete_rules.ts';
import { SYSTEM_TABLES } from '../migrations/20261208_0001_system_schema.ts';
import { SYSTEM_SCHEMA } from '../src/schema-meta.ts';

describe('reglas de borrado en SQL Server', () => {
  it('cubre todas las llaves con cascade o set null del esquema de sistema', () => {
    const rules = deleteRules();
    for (const table of SYSTEM_TABLES) {
      for (const fk of SYSTEM_SCHEMA[table].foreignKeys) {
        const rule = rules.get(fk.refTable)?.find((r) => r.table === table && r.column === fk.column);
        expect(rule?.action, `${table}.${fk.column}`).toBe(fk.onDelete.toUpperCase());
      }
    }
    expect(rules.get('user')).toContainEqual({ table: 'scheduler_tasks', column: 'user_id', action: 'SET NULL' });
  });

  it('crea un trigger por tabla referenciada solo en SQL Server', async () => {
    const run = async (client: string) => {
      const sql: string[] = [];
      const fake = { client: { config: { client } }, raw: async (s: string) => { if (s.startsWith('SELECT')) return [{ n: 0 }]; sql.push(s); return []; } };
      await up(fake as unknown as Knex);
      return sql;
    };
    expect(await run('better-sqlite3')).toEqual([]);
    const sql = await run('mssql');
    expect(sql).toHaveLength(deleteRules().size);
    expect(sql.find((s) => s.includes('ON [user] INSTEAD OF DELETE'))).toContain('UPDATE [user] SET [created_by_id] = NULL');
    expect(sql.find((s) => s.includes('ON [service] INSTEAD OF DELETE'))).toContain('DELETE FROM [role_service_access]');
  });
});
