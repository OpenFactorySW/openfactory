import type { Knex } from '@openfactory/core';
import type { ConnectionInfo, Driver } from './common.ts';
import type { ForeignKey, RawColumn, RawTable, Routine, RoutineParam } from '../types.ts';

type Row = Record<string, unknown>;

/** mysql2 devuelve [filas, campos] en raw(). */
function rows(r: unknown): Row[] {
  const a = Array.isArray(r) ? r[0] : r;
  return (Array.isArray(a) ? a : []).map((x) => Object.fromEntries(Object.entries(x as Row).map(([k, v]) => [k.toLowerCase(), v])));
}

const q = (s: string) => '`' + s.replace(/`/g, '``') + '`';

export const mysqlDriver: Driver = {
  name: 'mysql',
  nativeBoolean: false,
  supportsRoutines: true,

  knexConfig(c: ConnectionInfo) {
    const statements: string[] = [];
    if (c.timezone) statements.push(`SET time_zone = '${String(c.timezone).replace(/'/g, "''")}'`);
    if (c.modes) statements.push(`SET SESSION sql_mode = '${String(c.modes).replace(/'/g, "''")}'`);
    else if (c.strict) statements.push("SET SESSION sql_mode = 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'");
    if (c.charset && c.collation) statements.push(`SET NAMES ${c.charset} COLLATE ${c.collation}`);
    statements.push(...(c.statements ?? []));
    return {
      client: 'mysql2',
      connection: {
        host: c.unix_socket ? undefined : c.host, port: c.port ? Number(c.port) : 3306, socketPath: c.unix_socket || undefined,
        user: c.username, password: c.password, database: c.database, charset: c.charset || 'utf8mb4',
        // Fechas y números grandes como texto: el formato final lo decide el esquema.
        dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, decimalNumbers: false,
        ...(c.options ?? {}),
      } as Knex.MySql2ConnectionConfig,
      pool: {
        min: 0, max: 10,
        afterCreate: (conn: { query: (s: string, cb: (e: Error | null) => void) => void }, done: (e: Error | null, c: unknown) => void) => {
          const run = (i: number): void => {
            if (i >= statements.length) return done(null, conn);
            conn.query(statements[i], (e) => (e ? done(e, conn) : run(i + 1)));
          };
          run(0);
        },
      },
      acquireConnectionTimeout: 15000,
    };
  },

  defaultSchema(c) { return c.schema && c.schema !== 'default' ? c.schema : c.database ?? ''; },

  async listTables(db, schema) {
    const r = rows(await db.raw(
      'SELECT TABLE_NAME AS name, TABLE_TYPE AS type, TABLE_COMMENT AS comment FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME', [schema]));
    return r.map((t): RawTable => ({ name: String(t.name), isView: String(t.type).toUpperCase() === 'VIEW', comment: (t.comment as string) || null }));
  },

  async columns(db, schema, table) {
    const r = rows(await db.raw(`SHOW FULL COLUMNS FROM ${q(schema)}.${q(table)}`));
    return r.map((c): RawColumn => {
      const dbType = String(c.type);
      const extra = String(c.extra ?? '').toLowerCase();
      const def = c.default as string | null;
      const col: RawColumn = {
        name: String(c.field), dbType, allowNull: c.null === 'YES', default: def,
        isPrimaryKey: String(c.key).includes('PRI'), isUnique: String(c.key).includes('UNI'), isIndex: String(c.key).includes('MUL'),
        autoIncrement: extra.includes('auto_increment'),
        supportsMultibyte: !!c.collation && /^(utf|ucs)/i.test(String(c.collation)),
        comment: (c.comment as string) || null,
      };
      if (/^timestamp|^datetime/i.test(dbType) && def && /^current_timestamp/i.test(String(def))) {
        // DreamFactory publica la expresión tal como la entrega el motor ("current_timestamp()").
        if (extra.includes('on update current_timestamp')) {
          col.defaultExpression = 'CURRENT_TIMESTAMP on update CURRENT_TIMESTAMP';
          col.type = 'timestamp_on_update';
        } else {
          col.defaultExpression = 'CURRENT_TIMESTAMP';
          col.type = 'timestamp_on_create';
        }
      }
      return col;
    });
  },

  async foreignKeys(db, schema) {
    const r = rows(await db.raw(
      `SELECT kcu.TABLE_NAME AS t, kcu.COLUMN_NAME AS c, kcu.REFERENCED_TABLE_NAME AS rt, kcu.REFERENCED_COLUMN_NAME AS rc,
              rc.UPDATE_RULE AS upd, rc.DELETE_RULE AS del
         FROM information_schema.KEY_COLUMN_USAGE kcu
         JOIN information_schema.REFERENTIAL_CONSTRAINTS rc
           ON rc.CONSTRAINT_SCHEMA = kcu.CONSTRAINT_SCHEMA AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME AND rc.TABLE_NAME = kcu.TABLE_NAME
        WHERE kcu.TABLE_SCHEMA = ? AND kcu.REFERENCED_TABLE_NAME IS NOT NULL AND (kcu.REFERENCED_TABLE_SCHEMA = ? OR kcu.REFERENCED_TABLE_SCHEMA IS NULL)
        ORDER BY kcu.TABLE_NAME, kcu.CONSTRAINT_NAME, kcu.ORDINAL_POSITION`, [schema, schema]));
    return r.map((f): ForeignKey => ({
      table: String(f.t), column: String(f.c), refTable: String(f.rt), refColumn: String(f.rc),
      onUpdate: (f.upd as string) ?? null, onDelete: (f.del as string) ?? null,
    }));
  },

  async listRoutines(db, schema, kind) {
    const type = kind === 'procedure' ? 'PROCEDURE' : 'FUNCTION';
    const list = rows(await db.raw(
      'SELECT ROUTINE_NAME AS name, DTD_IDENTIFIER AS returns FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? AND ROUTINE_TYPE = ? ORDER BY ROUTINE_NAME', [schema, type]));
    const params = rows(await db.raw(
      `SELECT SPECIFIC_NAME AS routine, PARAMETER_NAME AS name, PARAMETER_MODE AS mode, DTD_IDENTIFIER AS type, ORDINAL_POSITION AS pos
         FROM information_schema.PARAMETERS WHERE SPECIFIC_SCHEMA = ? AND ROUTINE_TYPE = ? AND ORDINAL_POSITION > 0 ORDER BY SPECIFIC_NAME, ORDINAL_POSITION`, [schema, type]));
    return list.map((r): Routine => ({
      name: String(r.name), returns: (r.returns as string) ?? null,
      params: params.filter((p) => p.routine === r.name).map((p): RoutineParam => ({
        name: String(p.name), mode: (String(p.mode ?? 'IN').toUpperCase() as RoutineParam['mode']), dbType: String(p.type), position: Number(p.pos),
      })),
    }));
  },

  async callRoutine(db, schema, kind, routine, args) {
    const name = `${q(schema)}.${q(routine.name)}`;
    if (kind === 'function') {
      const vals = routine.params.map((p) => args[p.name] ?? null);
      const r = rows(await db.raw(`SELECT ${name}(${vals.map(() => '?').join(',')}) AS ${q(routine.name)}`, vals as never[]));
      return r[0]?.[routine.name] ?? null;
    }
    // Procedimiento: los OUT/INOUT pasan por variables de sesión en la misma conexión.
    return db.transaction(async (trx) => {
      const bind: unknown[] = [];
      const parts: string[] = [];
      for (const p of routine.params) {
        if (p.mode === 'IN') { parts.push('?'); bind.push(args[p.name] ?? null); continue; }
        const v = `@of_${p.name}`;
        if (p.mode === 'INOUT') await trx.raw(`SET ${v} = ?`, [args[p.name] ?? null] as never[]);
        parts.push(v);
      }
      const res = await trx.raw(`CALL ${name}(${parts.join(',')})`, bind as never[]);
      const first = Array.isArray(res) ? res[0] : res;
      // mysql2 devuelve una lista de conjuntos de resultados seguida de un OkPacket.
      const sets = Array.isArray(first) && Array.isArray(first[0]) ? (first as unknown[]).filter(Array.isArray) as Row[][] : Array.isArray(first) ? [first as Row[]] : [];
      const outs = routine.params.filter((p) => p.mode !== 'IN');
      let outValues: Row = {};
      if (outs.length) {
        const r = rows(await trx.raw(`SELECT ${outs.map((p) => `@of_${p.name} AS ${q(p.name)}`).join(', ')}`));
        outValues = Object.fromEntries(outs.map((p) => {
          const v = r[0]?.[p.name] ?? null;
          // Las variables de sesión llegan como texto; los parámetros numéricos se devuelven como número.
          return [p.name, v !== null && /^(tinyint|smallint|mediumint|int|integer|bigint|decimal|float|double)/i.test(p.dbType) && !Number.isNaN(Number(v)) ? Number(v) : v];
        }));
      }
      return { sets, out: outValues };
    });
  },
};
