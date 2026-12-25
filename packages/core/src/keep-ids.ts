import { AsyncLocalStorage } from 'node:async_hooks';
import type { Knex } from 'knex';

/**
 * Importación con ids conservados. Mientras corre una importación de paquete con "conservar ids", las altas
 * de las tablas indicadas usan el id que trae el registro en lugar de uno nuevo. Solo lo activa el importador
 * (no hay forma de pedirlo desde la API normal), y al terminar se ajustan las secuencias de cada motor.
 */
export interface KeepIdsScope { tables: Set<string>; used: Set<string> }

const store = new AsyncLocalStorage<KeepIdsScope>();

export function runKeepingIds<T>(tables: string[], fn: () => Promise<T>): Promise<T> {
  return store.run({ tables: new Set(tables), used: new Set() }, fn);
}

export function keepIdsScope(): KeepIdsScope | undefined { return store.getStore(); }

/** El id explícito que se debe usar al crear un registro de `table`, si corresponde. */
export function explicitIdFor(table: string, data: Record<string, unknown>): number | undefined {
  const s = store.getStore();
  if (!s || !s.tables.has(table)) return undefined;
  const id = Number(data.id);
  return Number.isInteger(id) && id > 0 ? id : undefined;
}

/**
 * Inserta con un id explícito. SQL Server necesita IDENTITY_INSERT, que vale por sesión: va en la misma
 * sentencia que el insert para que no dependa de la conexión que entregue el pool ni quede activo si falla.
 */
export async function insertWithId(trx: Knex, table: string, row: Record<string, unknown>): Promise<void> {
  const client = String(trx.client.config.client);
  if (client === 'mssql') {
    const cols = Object.keys(row);
    await trx.raw(
      `SET IDENTITY_INSERT ?? ON;
       BEGIN TRY INSERT INTO ?? (${cols.map(() => '??').join(', ')}) VALUES (${cols.map(() => '?').join(', ')}); END TRY
       BEGIN CATCH SET IDENTITY_INSERT ?? OFF; THROW; END CATCH;
       SET IDENTITY_INSERT ?? OFF;`,
      [table, table, ...cols, ...cols.map((c) => row[c] ?? null), table, table] as Knex.RawBinding[],
    );
  } else {
    await trx(table).insert(row);
  }
  store.getStore()?.used.add(table);
}

/**
 * Deja el siguiente valor autoincremental por encima del id más alto. SQLite y MySQL/MariaDB lo hacen solos;
 * PostgreSQL usa una secuencia, SQL Server la identidad y Oracle la secuencia <tabla>_seq de knex.
 */
export async function syncSequences(db: Knex, tables: Iterable<string>): Promise<void> {
  const client = String(db.client.config.client);
  for (const table of tables) {
    const max = Number(((await db(table).max('id as m').first()) as { m?: unknown } | undefined)?.m ?? 0);
    if (!max) continue;
    if (client === 'pg') {
      await db.raw(`SELECT setval(pg_get_serial_sequence(?, 'id'), ?, true)`, [table, max]);
    } else if (client === 'mssql') {
      await db.raw(`DBCC CHECKIDENT (?, RESEED, ${max})`, [table]);
    } else if (client === 'oracledb') {
      const seq = `${table}_seq`;
      const r = (await db.raw('SELECT last_number FROM user_sequences WHERE sequence_name = ?', [seq.toUpperCase()])) as Array<Record<string, unknown>>;
      const last = Number(r?.[0]?.LAST_NUMBER ?? 0);
      if (last && last <= max) {
        await db.raw(`ALTER SEQUENCE "${seq}" INCREMENT BY ${max - last + 1}`);
        await db.raw(`SELECT "${seq}".nextval FROM dual`);
        await db.raw(`ALTER SEQUENCE "${seq}" INCREMENT BY 1`);
      }
    }
  }
}
