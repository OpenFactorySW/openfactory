import { createRequire } from 'node:module';
import type { Knex } from '@openfactory/core';
import { customClient, type RawAdapter, type RawResult } from './custom-client.ts';
import { shortName, standardType, type ConnectionInfo, type Driver, type RawDdlDialect } from './common.ts';
import type { DfType, ForeignKey, RawColumn, RawTable, Routine, RoutineParam } from '../types.ts';

/**
 * SAP SQL Anywhere con el paquete "sqlanywhere" de SAP (necesita las bibliotecas cliente de SQL Anywhere).
 * Escrito desde cero a partir de las vistas de compatibilidad SYS.SYSCATALOG, SYSCOLUMNS, SYSINDEXES y SYSFOREIGNKEYS.
 *
 * Este driver compila pero no se probó contra un servidor: no hay imagen pública de SQL Anywhere.
 * Para usarlo: pnpm --filter @openfactory/sqldb add sqlanywhere
 */

type Row = Record<string, unknown>;
type Cb<T> = (err: Error | null, v: T) => void;
interface SaConn {
  connect(params: Row, cb: (e: Error | null) => void): void;
  disconnect(cb: (e: Error | null) => void): void;
  exec(sql: string, params: unknown[], cb: Cb<unknown>): void;
  commit(cb: (e: Error | null) => void): void;
  rollback(cb: (e: Error | null) => void): void;
}
interface SaState { conn: SaConn; inTx: boolean; __broken?: boolean }

const q = (s: string) => `"${s.replace(/"/g, '""')}"`;

const localRequire = createRequire(import.meta.url);
function saModule(): { createConnection(): SaConn } {
  try {
    return localRequire('sqlanywhere') as { createConnection(): SaConn };
  } catch (e) {
    throw new Error(`The sqlanywhere package is required for SQL Anywhere services. Install it with "pnpm --filter @openfactory/sqldb add sqlanywhere". ${(e as Error).message}`);
  }
}

function exec(c: SaConn, sql: string, params: unknown[]): Promise<unknown> {
  return new Promise((res, rej) => c.exec(sql, params, (e, r) => (e ? rej(withState(e)) : res(r))));
}
const done = (c: SaConn, how: 'commit' | 'rollback') => new Promise<void>((res, rej) => c[how]((e) => (e ? rej(e) : res())));

/** Los errores de sqlanywhere traen "Code: -193 Msg: ..."; -193 y -196 son llave duplicada, -194 y -195 integridad. */
function withState(e: Error & { sqlState?: string }): Error {
  const m = /Code:\s*(-?\d+)/.exec(e.message);
  if (m && ['-193', '-194', '-195', '-196', '-198'].includes(m[1])) e.sqlState = '23000';
  return e;
}

export const sqlanywhereAdapter: RawAdapter<SaState> = {
  packageName: 'sqlanywhere',
  connect(s) {
    const conn = saModule().createConnection();
    const params: Row = {
      Host: `${String(s.host ?? '127.0.0.1')}:${String(s.port ?? 2638)}`, UserId: s.user, Password: s.password,
      ...(s.server ? { ServerName: s.server } : {}), ...(s.database ? { DatabaseName: s.database } : {}),
      ...(s.charset ? { CharSet: s.charset } : {}),
      // Sin autocommit del cliente: se confirma cada sentencia fuera de una transacción de knex.
      AutoCommit: 'NO', ...((s.options as Row) ?? {}),
    };
    return new Promise((res, rej) => conn.connect(params, (e) => (e ? rej(e) : res({ conn, inTx: false }))));
  },
  close(c) { return new Promise((res) => c.conn.disconnect(() => res())); },
  async query(c, sql, bindings): Promise<RawResult> {
    const params = bindings.map((b) => (b instanceof Date ? b.toISOString().slice(0, 19).replace('T', ' ') : b));
    try {
      const r = await exec(c.conn, sql, params);
      if (!c.inTx) await done(c.conn, 'commit');
      if (Array.isArray(r)) return { rows: r as Row[] };
      return { rows: [], affected: typeof r === 'number' ? r : 0 };
    } catch (e) {
      if (!c.inTx) await done(c.conn, 'rollback').catch(() => undefined);
      throw e;
    }
  },
  async begin(c) { c.inTx = true; },
  async commit(c) { c.inTx = false; await done(c.conn, 'commit'); },
  async rollback(c) { c.inTx = false; await done(c.conn, 'rollback'); },
  async lastId(c) {
    const r = await exec(c.conn, 'SELECT @@identity AS "v"', []);
    return Array.isArray(r) && r[0] ? (r[0] as Row).v : null;
  },
};

function rows(r: unknown): Row[] {
  return (Array.isArray(r) ? r : []).map((x) => Object.fromEntries(Object.entries(x as Row).map(([k, v]) => [k.toLowerCase(), v])));
}
const str = (v: unknown) => (v == null ? null : String(v).trim());

export function saDbType(c: Row): string {
  const t = String(c.coltype).toLowerCase().trim();
  const len = Number(c.length);
  if (['char', 'varchar', 'nchar', 'nvarchar', 'binary', 'varbinary'].includes(t)) return `${t}(${len})`;
  if (t === 'decimal' || t === 'numeric') return `${t}(${len},${Number(c.syslength) || 0})`;
  return t;
}

export function saType(dbType: string): DfType | undefined {
  const t = dbType.toLowerCase();
  if (t === 'bit') return 'boolean';
  if (t === 'tinyint' || t === 'smallint' || t === 'unsigned smallint') return 'smallint';
  if (t === 'integer' || t === 'unsigned int') return 'integer';
  if (t === 'bigint' || t === 'unsigned bigint') return 'bigint';
  if (t === 'double') return 'double';
  if (t === 'real' || t === 'float') return 'float';
  if (t.startsWith('decimal') || t.startsWith('numeric')) return 'decimal';
  if (t === 'money' || t === 'smallmoney') return 'money';
  if (t === 'timestamp' || t === 'datetime' || t === 'smalldatetime') return 'datetime';
  if (t === 'timestamp with time zone') return 'timestamp';
  if (t === 'long varchar' || t === 'long nvarchar' || t === 'text' || t === 'xml') return 'text';
  if (t === 'long binary' || t === 'image' || t.startsWith('binary') || t.startsWith('varbinary')) return 'binary';
  if (t === 'uniqueidentifier') return 'uuid';
  return undefined;
}

function saDefault(def: unknown): { value: unknown; expression: string | null; auto: boolean } {
  if (def == null) return { value: null, expression: null, auto: false };
  const s = String(def).trim();
  if (/^autoincrement$/i.test(s)) return { value: null, expression: null, auto: true };
  if (!s || /^null$/i.test(s)) return { value: null, expression: null, auto: false };
  if (/^'.*'$/s.test(s)) return { value: s.slice(1, -1).replace(/''/g, "'"), expression: null, auto: false };
  if (/^-?\d+(\.\d+)?$/.test(s)) return { value: s, expression: null, auto: false };
  return { value: null, expression: s, auto: false };
}

const saDdl: RawDdlDialect = {
  quote: q,
  addColumn: 'ADD',
  supportsOnUpdate: true,
  constraintName: (n) => shortName(n, 128),
  columnType(f) {
    const type = String(f.type);
    if (type === 'id' || type === 'pk') return { sql: 'integer not null default autoincrement primary key', isPk: true };
    if (type === 'big_id') return { sql: 'bigint not null default autoincrement primary key', isPk: true };
    return {
      sql: standardType(f, {
        boolean: 'bit', double: 'double', float: 'real', text: 'long varchar', json: 'long varchar', jsonb: 'long varchar',
        binary: 'long binary', uuid: 'uniqueidentifier', money: 'money',
      }),
    };
  },
  expression(e) { return /^current[_ ]timestamp$/i.test(e.trim()) ? 'CURRENT TIMESTAMP' : e; },
  alterColumn(table, f, typeSql, def, nullable) {
    const t = q(table); const n = q(String(f.name));
    return [
      `ALTER TABLE ${t} ALTER ${n} ${typeSql}`,
      def === null ? `ALTER TABLE ${t} ALTER ${n} DROP DEFAULT` : `ALTER TABLE ${t} ALTER ${n} DEFAULT ${def}`,
      `ALTER TABLE ${t} ALTER ${n} ${nullable ? 'NULL' : 'NOT NULL'}`,
    ];
  },
  literal(v) {
    if (typeof v === 'number') return String(v);
    if (typeof v === 'boolean') return v ? '1' : '0';
    return `'${String(v).replace(/'/g, "''")}'`;
  },
  comment(table, column, text) {
    const t = `'${text.replace(/'/g, "''")}'`;
    return column ? `COMMENT ON COLUMN ${q(table)}.${q(column)} IS ${t}` : `COMMENT ON TABLE ${q(table)} IS ${t}`;
  },
};

export const sqlanywhereDriver: Driver = {
  name: 'sqlanywhere',
  nativeBoolean: false,
  supportsRoutines: true,
  insertReturning: true,
  rawDdl: saDdl,

  now(db: Knex) { return db.raw('CURRENT TIMESTAMP'); },

  knexConfig(c: ConnectionInfo) {
    const extra = c as Row;
    return {
      client: customClient('sqlanywhere', sqlanywhereAdapter as RawAdapter, { paging: 'topStart', insertId: 'lastId' }),
      connection: {
        host: c.host || '127.0.0.1', port: c.port ?? 2638, database: c.database, user: c.username, password: c.password,
        server: extra.server, charset: c.charset, options: c.options ?? {},
      },
      pool: { min: 0, max: 10 },
      acquireConnectionTimeout: 15000,
    } as unknown as Knex.Config;
  },

  defaultSchema(c) { return String(c.schema || c.username || 'DBA'); },

  async listTables(db, schema) {
    const r = rows(await db.raw(
      `SELECT tname AS "name", tabletype AS "type", remarks AS "comm" FROM SYS.SYSCATALOG WHERE creator = ? AND tabletype IN ('TABLE', 'VIEW') ORDER BY tname`, [schema]));
    return r.map((t): RawTable => ({ name: String(t.name), isView: String(t.type).trim() === 'VIEW', comment: str(t.comm) }));
  },

  async columns(db, schema, table) {
    const cols = rows(await db.raw(
      `SELECT cname, coltype, nulls, length, syslength, in_primary_key, default_value, remarks FROM SYS.SYSCOLUMNS
        WHERE creator = ? AND tname = ? ORDER BY colno`, [schema, table]));
    const idx = rows(await db.raw(
      `SELECT indextype, colnames FROM SYS.SYSINDEXES WHERE creator = ? AND tname = ?`, [schema, table]));
    const single = (i: Row) => {
      const parts = String(i.colnames ?? '').split(',');
      return parts.length === 1 ? parts[0].trim().replace(/\s+(ASC|DESC)$/i, '') : null;
    };
    const uniq = new Set(idx.filter((i) => /^unique/i.test(String(i.indextype))).map(single).filter(Boolean));
    const indexed = new Set(idx.filter((i) => !/^unique/i.test(String(i.indextype))).map(single).filter(Boolean));
    return cols.map((c): RawColumn => {
      const name = String(c.cname);
      const dbType = saDbType(c);
      const d = saDefault(c.default_value);
      const isDec = /^(decimal|numeric)/.test(dbType);
      const col: RawColumn = {
        name, dbType, allowNull: String(c.nulls) === 'Y', default: d.value, defaultExpression: d.expression,
        isPrimaryKey: String(c.in_primary_key) === 'Y', isUnique: uniq.has(name), isIndex: indexed.has(name),
        autoIncrement: d.auto, comment: str(c.remarks), supportsMultibyte: /^n(var)?char/.test(dbType),
        limits: isDec
          ? { size: Number(c.length), precision: Number(c.length), scale: Number(c.syslength) }
          : /char|binary/.test(dbType) && !dbType.startsWith('long') ? { size: Number(c.length), precision: null, scale: null } : { size: null, precision: null, scale: null },
      };
      const forced = saType(dbType);
      if (forced) col.type = forced;
      if (d.expression && /^current timestamp/i.test(d.expression) && dbType === 'timestamp') col.type = 'timestamp_on_create';
      return col;
    });
  },

  async foreignKeys(db, schema) {
    // columns: "col IS refcol" separados por coma.
    const r = rows(await db.raw(
      `SELECT foreign_tname AS "t", primary_tname AS "rt", columns AS "cols" FROM SYS.SYSFOREIGNKEYS WHERE foreign_creator = ? ORDER BY foreign_tname, role`, [schema]));
    const out: ForeignKey[] = [];
    for (const f of r) {
      for (const pair of String(f.cols ?? '').split(',')) {
        const m = /^\s*(\S+)\s+IS\s+(\S+)\s*$/i.exec(pair);
        if (m) out.push({ table: String(f.t), column: m[1], refTable: String(f.rt), refColumn: m[2], onUpdate: null, onDelete: null });
      }
    }
    return out;
  },

  async listRoutines(db, schema, kind) {
    const list = rows(await db.raw(
      `SELECT p.proc_id, p.proc_name FROM SYS.SYSPROCEDURE p JOIN SYS.SYSUSER u ON u.user_id = p.creator WHERE u.user_name = ? ORDER BY p.proc_name`, [schema]));
    if (!list.length) return [];
    const params = rows(await db.raw(
      `SELECT pp.proc_id, pp.parm_name, pp.parm_type, pp.parm_mode_in, pp.parm_mode_out, d.domain_name, pp.width, pp.scale
         FROM SYS.SYSPROCPARM pp JOIN SYS.SYSDOMAIN d ON d.domain_id = pp.domain_id
        WHERE pp.proc_id IN (${list.map(() => '?').join(',')}) ORDER BY pp.proc_id, pp.parm_id`, list.map((p) => p.proc_id) as never[]));
    const routines = list.map((r): Routine & { isFunc: boolean } => {
      const ps = params.filter((p) => Number(p.proc_id) === Number(r.proc_id));
      const ret = ps.find((p) => Number(p.parm_type) === 4);
      return {
        name: String(r.proc_name),
        isFunc: !!ret,
        returns: ret ? String(ret.domain_name).toLowerCase() : ps.some((p) => Number(p.parm_type) === 1) ? 'TABLE' : null,
        params: ps.filter((p) => Number(p.parm_type) === 0).map((p, i): RoutineParam => ({
          name: String(p.parm_name),
          mode: p.parm_mode_in === 'Y' && p.parm_mode_out === 'Y' ? 'INOUT' : p.parm_mode_out === 'Y' ? 'OUT' : 'IN',
          dbType: String(p.domain_name).toLowerCase(), position: i + 1,
        })),
      };
    });
    return routines.filter((r) => r.isFunc === (kind === 'function')).map(({ isFunc: _f, ...r }) => r);
  },

  async callRoutine(db, _schema, kind, routine, args) {
    const ins = routine.params.filter((p) => p.mode !== 'OUT');
    const vals = ins.map((p) => args[p.name] ?? args[p.name.toLowerCase()] ?? null);
    const marks = vals.map(() => '?').join(', ');
    if (kind === 'function') {
      const r = rows(await db.raw(`SELECT ${q(routine.name)}(${marks}) AS "v"`, vals as never[]));
      return r[0]?.v ?? null;
    }
    const r = rows(await db.raw(`CALL ${q(routine.name)}(${marks})`, vals as never[]));
    return { sets: r.length ? [r] : [], out: {} };
  },
};
