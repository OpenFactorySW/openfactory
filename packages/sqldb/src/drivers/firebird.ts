import { createRequire } from 'node:module';
import type { Knex } from '@openfactory/core';
import { customClient, type RawAdapter } from './custom-client.ts';
import { shortName, standardType, type ConnectionInfo, type Driver, type RawDdlDialect } from './common.ts';
import type { DfType, ForeignKey, RawColumn, RawTable, Routine, RoutineParam } from '../types.ts';

/**
 * Firebird 3 o superior con node-firebird (protocolo nativo en JavaScript, sin cliente fbclient).
 * La lectura del catálogo sigue a FirebirdSchema de df-firebird (Apache-2.0).
 */

type Row = Record<string, unknown>;
type Cb<T> = (err: Error | null, v: T) => void;
interface FbTx { query(sql: string, params: unknown[], cb: Cb<unknown>): void; commit(cb: (e: Error | null) => void): void; rollback(cb: (e: Error | null) => void): void }
interface FbDb { transaction(iso: unknown, cb: Cb<FbTx>): void; detach(cb?: (e: Error | null) => void): void }
interface FbConn { db: FbDb; tx: FbTx | null; __broken?: boolean }

const q = (s: string) => `"${s.replace(/"/g, '""')}"`;

// node-firebird es una dependencia de @openfactory/sqldb: se carga solo si hay un servicio Firebird.
const localRequire = createRequire(import.meta.url);
let fbCache: Row | null = null;
function fbModule(): Row {
  fbCache ??= localRequire('node-firebird') as Row;
  return fbCache;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
/** node-firebird crea las fechas en la zona local: se vuelven texto con la misma hora de la base. */
function localStamp(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function startTx(db: FbDb): Promise<FbTx> {
  const fb = fbModule();
  return new Promise((res, rej) => db.transaction(fb.ISOLATION_READ_COMMITTED, (e, tx) => (e ? rej(e) : res(tx))));
}
const endTx = (tx: FbTx, how: 'commit' | 'rollback') => new Promise<void>((res, rej) => tx[how]((e) => (e ? rej(e) : res())));

/** Lee los BLOB (llegan como funciones) dentro de la misma transacción; blobAsText de node-firebird se bloquea con Firebird 5. */
async function readBlobs(rows: Row[], tx: FbTx): Promise<void> {
  for (const row of rows) {
    for (const [k, v] of Object.entries(row)) {
      if (typeof v !== 'function') continue;
      row[k] = await new Promise<Buffer>((res, rej) => {
        (v as (tx: FbTx, cb: (e: Error | null, name: string, ev: NodeJS.EventEmitter) => void) => void)(tx, (e, _n, ev) => {
          if (e) return rej(e);
          const chunks: Buffer[] = [];
          ev.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
          ev.on('end', () => res(Buffer.concat(chunks)));
          ev.on('error', rej);
        });
      });
    }
  }
}

export const firebirdAdapter: RawAdapter<FbConn> = {
  packageName: 'node-firebird',
  connect(s) {
    const fb = fbModule() as { attach(o: Row, cb: Cb<FbDb>): void };
    return new Promise((res, rej) => fb.attach({
      host: s.host, port: s.port, database: s.database, user: s.user, password: s.password, role: s.role ?? null,
      lowercase_keys: false, blobAsText: false, encoding: s.charset || 'UTF8', pageSize: 4096,
    }, (e, db) => (e ? rej(e) : res({ db, tx: null }))));
  },
  close(c) { return new Promise((res) => c.db.detach(() => res())); },
  async query(c, sql, bindings) {
    const run = (tx: FbTx) => new Promise<unknown>((res, rej) => tx.query(sql, bindings.map((b) => (b instanceof Date ? localStamp(b) : b)), (e, r) => (e ? rej(e) : res(r))));
    let out: unknown;
    let rows: Row[];
    if (c.tx) {
      out = await run(c.tx);
      rows = Array.isArray(out) ? (out as Row[]) : out && typeof out === 'object' ? [out as Row] : [];
      await readBlobs(rows, c.tx);
    } else {
      // Fuera de una transacción de knex: una transacción por sentencia (autocommit).
      const tx = await startTx(c.db);
      try {
        out = await run(tx);
        rows = Array.isArray(out) ? (out as Row[]) : out && typeof out === 'object' ? [out as Row] : [];
        await readBlobs(rows, tx);
        await endTx(tx, 'commit');
      } catch (e) {
        await endTx(tx, 'rollback').catch(() => undefined);
        throw e;
      }
    }
    for (const r of rows) for (const [k, v] of Object.entries(r)) if (v instanceof Date) r[k] = localStamp(v);
    return { rows };
  },
  async begin(c) { c.tx = await startTx(c.db); },
  async commit(c) { const tx = c.tx; c.tx = null; if (tx) await endTx(tx, 'commit'); },
  async rollback(c) { const tx = c.tx; c.tx = null; if (tx) await endTx(tx, 'rollback'); },
};

/** Tipo de columna como lo nombra df-firebird a partir de RDB$FIELD_TYPE y RDB$FIELD_SUB_TYPE. */
export function fbDbType(type: number, sub: number): string {
  const num = (base: string) => (sub === 1 ? 'numeric' : sub === 2 ? 'decimal' : base);
  switch (type) {
    case 7: return num('smallint');
    case 8: return num('integer');
    case 10: return 'float';
    case 12: return 'date';
    case 13: return 'time';
    case 14: return 'char';
    case 16: return num('bigint');
    case 23: return 'boolean';
    case 26: return num('int128');
    case 27: return 'double';
    case 28: return 'time with time zone';
    case 29: return 'timestamp with time zone';
    case 35: return 'timestamp';
    case 37: return 'varchar';
    case 261: return sub === 1 ? 'text' : 'blob';
    default: return `${type}:${sub}`;
  }
}

function fbType(dbType: string): DfType | undefined {
  switch (dbType) {
    case 'smallint': return 'smallint';
    case 'integer': return 'integer';
    case 'bigint': case 'int128': return 'bigint';
    case 'numeric': case 'decimal': return 'decimal';
    case 'float': return 'float';
    case 'double': return 'double';
    case 'char': case 'varchar': return 'string';
    case 'text': return 'text';
    case 'blob': return 'binary';
    case 'timestamp with time zone': return 'timestamp';
    case 'time with time zone': return 'time';
    default: return undefined;
  }
}

/** RDB$DEFAULT_SOURCE ("DEFAULT 0", "DEFAULT 'abc'", "DEFAULT CURRENT_TIMESTAMP") a valor o expresión. */
export function fbDefault(src: unknown): { value: unknown; expression: string | null } {
  if (src == null) return { value: null, expression: null };
  const s = String(src).trim().replace(/^default\s+/i, '').trim();
  if (!s || /^null$/i.test(s)) return { value: null, expression: null };
  // DreamFactory guarda CURRENT_TIMESTAMP entre comillas; Firebird lo interpreta igual.
  if (/^'(current_timestamp|now|today)'$/i.test(s)) return { value: null, expression: 'CURRENT_TIMESTAMP' };
  if (/^'.*'$/s.test(s)) return { value: s.slice(1, -1).replace(/''/g, "'"), expression: null };
  if (/^-?\d+(\.\d+)?$/.test(s)) return { value: s, expression: null };
  if (/^(true|false)$/i.test(s)) return { value: s.toLowerCase() === 'true' ? 1 : 0, expression: null };
  return { value: null, expression: s };
}

const RULE: Record<string, string> = { RESTRICT: 'RESTRICT', 'NO ACTION': 'NO ACTION', CASCADE: 'CASCADE', 'SET NULL': 'SET NULL', 'SET DEFAULT': 'SET DEFAULT' };

const fbDdl: RawDdlDialect = {
  quote: q,
  addColumn: 'ADD',
  supportsOnUpdate: true,
  noBoolean: true,
  constraintName: (n) => shortName(n, 63),
  columnType(f) {
    const type = String(f.type);
    if (type === 'id' || type === 'pk') return { sql: 'integer generated by default as identity primary key', isPk: true };
    if (type === 'big_id') return { sql: 'bigint generated by default as identity primary key', isPk: true };
    const t = standardType(f, { text: 'blob sub_type text', json: 'blob sub_type text', jsonb: 'blob sub_type text', binary: 'blob sub_type binary', money: 'decimal(18,4)', float: 'float' });
    // Firebird admite hasta 18 dígitos en decimal (38 desde la versión 4).
    return { sql: t.replace(/^decimal\((\d+),/, (_m, p) => `decimal(${Math.min(Number(p), 18)},`) };
  },
  alterColumn(table, f, typeSql, def, nullable) {
    const n = q(String(f.name));
    return [
      `ALTER TABLE ${q(table)} ALTER COLUMN ${n} TYPE ${typeSql}`,
      def === null ? `ALTER TABLE ${q(table)} ALTER COLUMN ${n} DROP DEFAULT` : `ALTER TABLE ${q(table)} ALTER COLUMN ${n} SET DEFAULT ${def}`,
      `ALTER TABLE ${q(table)} ALTER COLUMN ${n} ${nullable ? 'DROP' : 'SET'} NOT NULL`,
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

function rows(r: unknown): Row[] { return Array.isArray(r) ? (r as Row[]) : []; }
const str = (v: unknown) => (v == null ? null : String(v).trim());

export const firebirdDriver: Driver = {
  name: 'firebird',
  nativeBoolean: false,
  supportsRoutines: true,
  insertReturning: true,
  noRowCount: true,
  rawDdl: fbDdl,

  now(db: Knex) { return db.raw('CURRENT_TIMESTAMP'); },

  knexConfig(c: ConnectionInfo) {
    return {
      client: customClient('firebird', firebirdAdapter as RawAdapter, { paging: 'fetch', insertId: 'returning' }),
      connection: {
        host: c.host || '127.0.0.1', port: c.port ? Number(c.port) : 3050, database: c.database,
        user: c.username, password: c.password, charset: c.charset || 'UTF8', ...(c.options ?? {}),
      },
      pool: { min: 0, max: 10 },
      acquireConnectionTimeout: 15000,
    } as unknown as Knex.Config;
  },

  defaultSchema() { return ''; },

  async listTables(db) {
    const r = rows(await db.raw(
      `SELECT TRIM(RDB$RELATION_NAME) AS "name", CASE WHEN RDB$VIEW_BLR IS NULL THEN 0 ELSE 1 END AS "view", RDB$DESCRIPTION AS "comm" FROM RDB$RELATIONS
        WHERE (RDB$SYSTEM_FLAG = 0 OR RDB$SYSTEM_FLAG IS NULL) AND RDB$RELATION_TYPE IN (0, 1) ORDER BY RDB$RELATION_NAME`));
    return r.map((t): RawTable => ({ name: String(t.name), isView: Number(t.view) === 1, comment: str(t.comm) }));
  },

  async columns(db, _schema, table) {
    const cols = rows(await db.raw(
      `SELECT TRIM(r.RDB$FIELD_NAME) AS "name", f.RDB$FIELD_TYPE AS "type", f.RDB$FIELD_SUB_TYPE AS "sub_type",
              f.RDB$FIELD_LENGTH AS "length", f.RDB$CHARACTER_LENGTH AS "char_length", f.RDB$FIELD_PRECISION AS "precision",
              f.RDB$FIELD_SCALE AS "scale", r.RDB$NULL_FLAG AS "non_nullable", r.RDB$DEFAULT_SOURCE AS "default",
              r.RDB$DESCRIPTION AS "comment", r.RDB$IDENTITY_TYPE AS "identity", TRIM(cs.RDB$CHARACTER_SET_NAME) AS "charset"
         FROM RDB$RELATION_FIELDS r
         LEFT JOIN RDB$FIELDS f ON r.RDB$FIELD_SOURCE = f.RDB$FIELD_NAME
         LEFT JOIN RDB$CHARACTER_SETS cs ON cs.RDB$CHARACTER_SET_ID = f.RDB$CHARACTER_SET_ID
        WHERE r.RDB$RELATION_NAME = ? ORDER BY r.RDB$FIELD_POSITION`, [table]));
    // Autoincremento a la antigua (secuencia + trigger BEFORE INSERT), como lo crea DreamFactory.
    const triggers = rows(await db.raw(
      `SELECT RDB$TRIGGER_SOURCE AS "src" FROM RDB$TRIGGERS WHERE RDB$RELATION_NAME = ? AND RDB$TRIGGER_TYPE = 1 AND RDB$TRIGGER_INACTIVE = 0`, [table]))
      .map((t) => String(t.src ?? ''));
    const cons = rows(await db.raw(
      `SELECT TRIM(rc.RDB$CONSTRAINT_TYPE) AS "type", TRIM(s.RDB$FIELD_NAME) AS "col",
              (SELECT COUNT(*) FROM RDB$INDEX_SEGMENTS x WHERE x.RDB$INDEX_NAME = rc.RDB$INDEX_NAME) AS "n"
         FROM RDB$RELATION_CONSTRAINTS rc JOIN RDB$INDEX_SEGMENTS s ON s.RDB$INDEX_NAME = rc.RDB$INDEX_NAME
        WHERE rc.RDB$RELATION_NAME = ? AND rc.RDB$CONSTRAINT_TYPE IN ('PRIMARY KEY', 'UNIQUE')`, [table]));
    const idx = rows(await db.raw(
      `SELECT TRIM(s.RDB$FIELD_NAME) AS "col" FROM RDB$INDICES i JOIN RDB$INDEX_SEGMENTS s ON s.RDB$INDEX_NAME = i.RDB$INDEX_NAME
        WHERE i.RDB$RELATION_NAME = ? AND COALESCE(i.RDB$UNIQUE_FLAG, 0) = 0 AND i.RDB$SEGMENT_COUNT = 1
          AND NOT EXISTS (SELECT 1 FROM RDB$RELATION_CONSTRAINTS rc WHERE rc.RDB$INDEX_NAME = i.RDB$INDEX_NAME)`, [table]));
    const pk = new Set(cons.filter((k) => k.type === 'PRIMARY KEY').map((k) => String(k.col)));
    const uniq = new Set(cons.filter((k) => k.type === 'UNIQUE' && Number(k.n) === 1).map((k) => String(k.col)));
    const indexed = new Set(idx.map((i) => String(i.col)));
    return cols.map((c): RawColumn => {
      const name = String(c.name);
      const dbType = fbDbType(Number(c.type), Number(c.sub_type ?? 0));
      const precision = Number(c.precision) || 0;
      const scale = -Number(c.scale ?? 0);
      // Como df-firebird: con precisión, el largo es la precisión; si no, el largo en caracteres.
      const limits = precision > 0
        ? { size: precision, precision, scale: scale > 0 ? scale : null }
        : { size: Number(c.char_length) > 0 ? Number(c.char_length) : null, precision: null, scale: null };
      const ident = c.identity != null || triggers.some((t) => t.toLowerCase().includes(name.toLowerCase()));
      const d = fbDefault(c.default);
      const col: RawColumn = {
        name, dbType, allowNull: !c.non_nullable, default: d.value, defaultExpression: d.expression,
        isPrimaryKey: pk.has(name), isUnique: uniq.has(name), isIndex: indexed.has(name),
        autoIncrement: ident && pk.has(name), comment: str(c.comment),
        supportsMultibyte: /^(utf|ucs)/i.test(String(c.charset ?? '')) && /char|text/.test(dbType),
        limits,
      };
      const forced = fbType(dbType);
      if (forced) col.type = forced;
      if (d.expression && /^current_timestamp|^'?now'?$/i.test(d.expression) && /timestamp/.test(dbType)) col.type = 'timestamp_on_create';
      return col;
    });
  },

  async foreignKeys(db) {
    const r = rows(await db.raw(
      `SELECT TRIM(rc.RDB$RELATION_NAME) AS "t", TRIM(s.RDB$FIELD_NAME) AS "c", TRIM(rc2.RDB$RELATION_NAME) AS "rt",
              TRIM(s2.RDB$FIELD_NAME) AS "rc", TRIM(refc.RDB$UPDATE_RULE) AS "upd", TRIM(refc.RDB$DELETE_RULE) AS "del"
         FROM RDB$RELATION_CONSTRAINTS rc
         JOIN RDB$REF_CONSTRAINTS refc ON refc.RDB$CONSTRAINT_NAME = rc.RDB$CONSTRAINT_NAME
         JOIN RDB$RELATION_CONSTRAINTS rc2 ON rc2.RDB$CONSTRAINT_NAME = refc.RDB$CONST_NAME_UQ
         JOIN RDB$INDEX_SEGMENTS s ON s.RDB$INDEX_NAME = rc.RDB$INDEX_NAME
         JOIN RDB$INDEX_SEGMENTS s2 ON s2.RDB$INDEX_NAME = rc2.RDB$INDEX_NAME AND s2.RDB$FIELD_POSITION = s.RDB$FIELD_POSITION
        WHERE rc.RDB$CONSTRAINT_TYPE = 'FOREIGN KEY'
        ORDER BY rc.RDB$RELATION_NAME, rc.RDB$CONSTRAINT_NAME, s.RDB$FIELD_POSITION`));
    return r.map((f): ForeignKey => ({
      table: String(f.t), column: String(f.c), refTable: String(f.rt), refColumn: String(f.rc),
      onUpdate: RULE[String(f.upd)] ?? null, onDelete: RULE[String(f.del)] ?? null,
    }));
  },

  async listRoutines(db, _schema, kind) {
    if (kind === 'procedure') {
      const list = rows(await db.raw(
        `SELECT TRIM(RDB$PROCEDURE_NAME) AS "name", RDB$PROCEDURE_TYPE AS "ptype" FROM RDB$PROCEDURES
          WHERE COALESCE(RDB$SYSTEM_FLAG, 0) = 0 AND RDB$PACKAGE_NAME IS NULL ORDER BY RDB$PROCEDURE_NAME`));
      const params = rows(await db.raw(
        `SELECT TRIM(p.RDB$PROCEDURE_NAME) AS "routine", TRIM(p.RDB$PARAMETER_NAME) AS "name", p.RDB$PARAMETER_TYPE AS "io",
                p.RDB$PARAMETER_NUMBER AS "pos", f.RDB$FIELD_TYPE AS "type", f.RDB$FIELD_SUB_TYPE AS "sub"
           FROM RDB$PROCEDURE_PARAMETERS p LEFT JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = p.RDB$FIELD_SOURCE
          WHERE p.RDB$PACKAGE_NAME IS NULL ORDER BY p.RDB$PROCEDURE_NAME, p.RDB$PARAMETER_TYPE, p.RDB$PARAMETER_NUMBER`));
      return list.map((r): Routine => ({
        name: String(r.name),
        // Procedimiento seleccionable (SUSPEND): devuelve filas.
        returns: Number(r.ptype) === 1 ? 'TABLE' : null,
        params: params.filter((p) => p.routine === r.name).map((p, i): RoutineParam => ({
          name: String(p.name), mode: Number(p.io) === 1 ? 'OUT' : 'IN', dbType: fbDbType(Number(p.type), Number(p.sub ?? 0)), position: i + 1,
        })),
      }));
    }
    const list = rows(await db.raw(
      `SELECT TRIM(RDB$FUNCTION_NAME) AS "name" FROM RDB$FUNCTIONS
        WHERE COALESCE(RDB$SYSTEM_FLAG, 0) = 0 AND RDB$PACKAGE_NAME IS NULL AND RDB$MODULE_NAME IS NULL ORDER BY RDB$FUNCTION_NAME`));
    const args = rows(await db.raw(
      `SELECT TRIM(a.RDB$FUNCTION_NAME) AS "routine", TRIM(a.RDB$ARGUMENT_NAME) AS "name", a.RDB$ARGUMENT_POSITION AS "pos",
              f.RDB$FIELD_TYPE AS "type", f.RDB$FIELD_SUB_TYPE AS "sub"
         FROM RDB$FUNCTION_ARGUMENTS a LEFT JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = a.RDB$FIELD_SOURCE
        WHERE a.RDB$PACKAGE_NAME IS NULL ORDER BY a.RDB$FUNCTION_NAME, a.RDB$ARGUMENT_POSITION`));
    return list.map((r): Routine => {
      const mine = args.filter((a) => a.routine === r.name);
      const ret = mine.find((a) => Number(a.pos) === 0);
      return {
        name: String(r.name),
        returns: ret ? fbDbType(Number(ret.type), Number(ret.sub ?? 0)) : null,
        params: mine.filter((a) => Number(a.pos) > 0).map((a): RoutineParam => ({
          name: String(a.name), mode: 'IN', dbType: fbDbType(Number(a.type), Number(a.sub ?? 0)), position: Number(a.pos),
        })),
      };
    });
  },

  async callRoutine(db, _schema, kind, routine, args) {
    const ins = routine.params.filter((p) => p.mode !== 'OUT');
    const vals = ins.map((p) => args[p.name] ?? args[p.name.toLowerCase()] ?? null);
    const marks = vals.map(() => '?').join(', ');
    if (kind === 'function') {
      const r = rows(await db.raw(`SELECT ${q(routine.name)}(${marks}) AS "v" FROM RDB$DATABASE`, vals as never[]));
      return r[0]?.v ?? null;
    }
    if (routine.returns === 'TABLE') {
      const r = rows(await db.raw(`SELECT * FROM ${q(routine.name)}${ins.length ? `(${marks})` : ''}`, vals as never[]));
      return { sets: [r], out: {} };
    }
    const r = rows(await db.raw(`EXECUTE PROCEDURE ${q(routine.name)}${ins.length ? ` ${marks}` : ''}`, vals as never[]));
    const out: Row = {};
    for (const p of routine.params.filter((x) => x.mode === 'OUT')) out[p.name] = r[0]?.[p.name] ?? null;
    return { sets: [], out };
  },
};
