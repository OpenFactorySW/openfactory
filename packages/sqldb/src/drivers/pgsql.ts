import type { Knex } from '@openfactory/core';
import type { ConnectionInfo, Driver } from './common.ts';
import type { ForeignKey, RawColumn, RawTable, Routine, RoutineParam } from '../types.ts';

type Row = Record<string, unknown>;

function rows(r: unknown): Row[] { return ((r as { rows?: Row[] })?.rows ?? []); }
const q = (s: string) => `"${s.replace(/"/g, '""')}"`;

let parsersSet = false;
/** Fechas y numéricos como texto, igual que PDO; el formato final lo decide el esquema. */
export async function setPgTypeParsers(): Promise<void> {
  if (parsersSet) return;
  parsersSet = true;
  const pg = (await import('pg' as string)).default as unknown as { types: { setTypeParser(oid: number, fn: (v: string) => unknown): void } };
  for (const oid of [1082, 1083, 1114, 1184, 1266]) pg.types.setTypeParser(oid, (v) => v);
}

export const pgsqlDriver: Driver = {
  name: 'pgsql',
  nativeBoolean: true,
  supportsRoutines: true,

  knexConfig(c: ConnectionInfo) {
    const schema = c.schema && c.schema !== 'default' ? c.schema : 'public';
    return {
      client: 'pg',
      connection: {
        host: c.host, port: c.port ? Number(c.port) : 5432, user: c.username, password: c.password, database: c.database,
        ...(c.options ?? {}),
      } as Knex.PgConnectionConfig,
      searchPath: [schema, 'public'],
      pool: {
        min: 0, max: 10,
        afterCreate: (conn: { query: (s: string, cb: (e: Error | null) => void) => void }, done: (e: Error | null, c: unknown) => void) => {
          const statements = [...(c.timezone ? [`SET TIME ZONE '${String(c.timezone).replace(/'/g, "''")}'`] : []), ...(c.statements ?? [])];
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

  defaultSchema(c) { return c.schema && c.schema !== 'default' ? c.schema : 'public'; },

  async listTables(db, schema) {
    const r = rows(await db.raw(
      `SELECT c.relname AS name, c.relkind AS kind, obj_description(c.oid, 'pg_class') AS comment
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = ? AND c.relkind IN ('r','v','m','p') ORDER BY c.relname`, [schema]));
    return r.map((t): RawTable => ({ name: String(t.name), isView: t.kind === 'v' || t.kind === 'm', comment: (t.comment as string) ?? null }));
  },

  async columns(db, schema, table) {
    const cols = rows(await db.raw(
      `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable,
              pg_get_expr(d.adbin, d.adrelid) AS def, col_description(a.attrelid, a.attnum) AS comment,
              a.attidentity AS ident, t.typname AS typname
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_type t ON t.oid = a.atttypid
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE n.nspname = ? AND c.relname = ? AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY a.attnum`, [schema, table]));
    const cons = rows(await db.raw(
      `SELECT con.contype AS type, array_to_string(array_agg(a.attname ORDER BY k.ord), ',') AS cols
         FROM pg_constraint con
         JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
         CROSS JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
         JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
        WHERE n.nspname = ? AND c.relname = ? AND con.contype IN ('p','u')
        GROUP BY con.oid, con.contype`, [schema, table]));
    const idx = rows(await db.raw(
      `SELECT a.attname AS col FROM pg_index i
         JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
        WHERE n.nspname = ? AND c.relname = ? AND NOT i.indisprimary AND NOT i.indisunique AND i.indnatts = 1`, [schema, table]));
    const pk = new Set<string>(), uniq = new Set<string>();
    for (const k of cons) {
      const list = String(k.cols).split(',');
      if (k.type === 'p') list.forEach((x) => pk.add(x));
      else if (list.length === 1) uniq.add(list[0]);
    }
    const indexed = new Set(idx.map((i) => String(i.col)));
    return cols.map((c): RawColumn => {
      const def = c.def as string | null;
      const auto = (!!def && /^nextval\(/i.test(def)) || (c.ident === 'a' || c.ident === 'd');
      const dbType = String(c.type);
      const col: RawColumn = {
        name: String(c.name), dbType, allowNull: !!c.nullable, default: auto ? null : def,
        isPrimaryKey: pk.has(String(c.name)), isUnique: uniq.has(String(c.name)), isIndex: indexed.has(String(c.name)),
        autoIncrement: auto, comment: (c.comment as string) ?? null,
      };
      if (def && /^(now\(\)|current_timestamp|CURRENT_TIMESTAMP)/i.test(def) && /timestamp/i.test(dbType)) {
        col.default = null;
        col.defaultExpression = 'CURRENT_TIMESTAMP';
        col.type = 'timestamp_on_create';
      }
      return col;
    });
  },

  async foreignKeys(db, schema) {
    const r = rows(await db.raw(
      `SELECT c.relname AS t, a.attname AS c, rc.relname AS rt, ra.attname AS rc, con.confupdtype AS upd, con.confdeltype AS del
         FROM pg_constraint con
         JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_class rc ON rc.oid = con.confrelid
         CROSS JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS k(attnum, refnum, ord)
         JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
         JOIN pg_attribute ra ON ra.attrelid = con.confrelid AND ra.attnum = k.refnum
        WHERE n.nspname = ? AND con.contype = 'f'
        ORDER BY c.oid, con.oid, k.ord`, [schema]));
    const rule: Record<string, string> = { a: 'NO ACTION', r: 'RESTRICT', c: 'CASCADE', n: 'SET NULL', d: 'SET DEFAULT' };
    return r.map((f): ForeignKey => ({
      table: String(f.t), column: String(f.c), refTable: String(f.rt), refColumn: String(f.rc),
      onUpdate: rule[String(f.upd)] ?? null, onDelete: rule[String(f.del)] ?? null,
    }));
  },

  async listRoutines(db, schema, kind) {
    const r = rows(await db.raw(
      `SELECT p.proname AS name, pg_get_function_result(p.oid) AS returns, p.proargnames AS argnames,
              p.proargmodes AS argmodes, oidvectortypes(p.proargtypes) AS intypes, p.prokind AS prokind
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = ? AND p.prokind = ? ORDER BY p.proname`, [schema, kind === 'procedure' ? 'p' : 'f']));
    return r.map((p): Routine => {
      const names = (Array.isArray(p.argnames) ? p.argnames : String(p.argnames ?? '').replace(/[{}]/g, '').split(',').filter(Boolean)) as string[];
      const modes = (Array.isArray(p.argmodes) ? p.argmodes : String(p.argmodes ?? '').replace(/[{}]/g, '').split(',').filter(Boolean)) as string[];
      const types = String(p.intypes ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      const mode = (m: string | undefined): RoutineParam['mode'] => (m === 'o' || m === 't' ? 'OUT' : m === 'b' ? 'INOUT' : 'IN');
      let ti = 0;
      const params = names.map((n, i): RoutineParam => {
        const md = mode(modes[i]);
        return { name: n || `p${i + 1}`, mode: md, dbType: md === 'OUT' ? '' : types[ti++] ?? '', position: i + 1 };
      });
      return { name: String(p.name), returns: (p.returns as string) ?? null, params };
    });
  },

  async callRoutine(db, schema, kind, routine, args) {
    const ins = routine.params.filter((p) => p.mode !== 'OUT');
    const vals = ins.map((p) => args[p.name] ?? null);
    const name = `${q(schema)}.${q(routine.name)}`;
    if (kind === 'procedure') {
      const all = routine.params.map((p) => (p.mode === 'OUT' ? 'NULL' : '?'));
      const r = rows(await db.raw(`CALL ${name}(${all.join(',')})`, vals as never[]));
      return { sets: [], out: r[0] ?? {} };
    }
    const r = rows(await db.raw(`SELECT * FROM ${name}(${vals.map(() => '?').join(',')})`, vals as never[]));
    // Función escalar: una fila con una columna (el nombre de la función) -> el valor.
    if (r.length === 1 && Object.keys(r[0]).length === 1 && !/^(setof|table|record)/i.test(String(routine.returns ?? ''))) return Object.values(r[0])[0];
    return r;
  },
};
