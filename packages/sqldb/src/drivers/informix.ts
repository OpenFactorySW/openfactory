import type { Knex } from '@openfactory/core';
import { customClient, type RawAdapter } from './custom-client.ts';
import { shortName, standardType, type ConnectionInfo, type Driver, type RawDdlDialect } from './common.ts';
import { cliConnString, ibmAdapter, type IbmConn } from './ibm.ts';
import type { DfType, ForeignKey, RawColumn, RawTable, Routine, RoutineParam } from '../types.ts';

/**
 * Informix con ibm_db por DRDA (puerto DRDA del servidor, 9089 por omisión).
 * Escrito desde cero a partir del catálogo systables, syscolumns, sysconstraints, sysindexes y sysreferences.
 *
 * Sin DELIMIDENT, Informix toma "x" como texto: los identificadores van sin comillas (en minúscula).
 */

type Row = Record<string, unknown>;

const q = (s: string) => s;

function rows(r: unknown): Row[] {
  return (Array.isArray(r) ? r : []).map((x) => Object.fromEntries(Object.entries(x as Row).map(([k, v]) => [k.toLowerCase(), v])));
}
const str = (v: unknown) => (v == null ? null : String(v).trim());

const DT_UNITS = ['year', '', 'month', '', 'day', '', 'hour', '', 'minute', '', 'second', 'fraction(1)', 'fraction(2)', 'fraction(3)', 'fraction(4)', 'fraction(5)'];

/** Tipo nativo a partir de syscolumns.coltype (sin el bit de NOT NULL) y collength. */
export function ifxDbType(coltype: number, len: number, xname: string | null): string {
  const base = coltype & 0xff;
  switch (base) {
    case 0: return `char(${len})`;
    case 1: return 'smallint';
    case 2: return 'integer';
    case 3: return 'float';
    case 4: return 'smallfloat';
    case 5: case 8: {
      const p = Math.floor(len / 256); const s = len % 256;
      return `${base === 8 ? 'money' : 'decimal'}(${p}${s === 255 ? '' : `,${s}`})`;
    }
    case 6: return 'serial';
    case 7: return 'date';
    case 10: {
      const first = (len >> 4) & 0x0f; const last = len & 0x0f;
      return `datetime ${DT_UNITS[first]} to ${DT_UNITS[last]}`;
    }
    case 11: return 'byte';
    case 12: return 'text';
    case 13: return `varchar(${len % 256})`;
    case 14: return 'interval';
    case 15: return `nchar(${len})`;
    case 16: return `nvarchar(${len % 256})`;
    case 17: return 'int8';
    case 18: return 'serial8';
    case 43: return `lvarchar(${len})`;
    case 45: return 'boolean';
    case 52: return 'bigint';
    case 53: return 'bigserial';
    default: return xname ? xname.toLowerCase() : `lvarchar(${len})`;
  }
}

export function ifxType(dbType: string): DfType | undefined {
  const t = dbType.toLowerCase();
  if (t === 'smallint') return 'smallint';
  if (t === 'integer' || t === 'serial') return 'integer';
  if (t === 'bigint' || t === 'int8' || t === 'serial8' || t === 'bigserial') return 'bigint';
  if (t === 'float') return 'double';
  if (t === 'smallfloat') return 'float';
  if (t.startsWith('decimal')) return 'decimal';
  if (t.startsWith('money')) return 'money';
  if (t === 'date') return 'date';
  if (t.startsWith('datetime hour')) return 'time';
  if (t.startsWith('datetime year to day')) return 'date';
  if (t.startsWith('datetime')) return 'datetime';
  if (t === 'text' || t === 'clob' || t.startsWith('lvarchar')) return 'text';
  if (t === 'byte' || t === 'blob') return 'binary';
  if (t === 'boolean') return 'boolean';
  return undefined;
}

/** sysdefaults: L = literal (los numéricos llevan un prefijo binario antes del valor), C = CURRENT, T = TODAY, U = USER, N = NULL. */
function ifxDefault(kind: unknown, text: unknown, dbType: string): { value: unknown; expression: string | null } {
  const k = String(kind ?? '').trim();
  if (k === 'C') return { value: null, expression: 'CURRENT' };
  if (k === 'T') return { value: null, expression: 'TODAY' };
  if (k === 'U') return { value: null, expression: 'USER' };
  if (k !== 'L') return { value: null, expression: null };
  const s = String(text ?? '').trim();
  if (/^(smallint|integer|bigint|int8|float|smallfloat|decimal|money)/.test(dbType)) {
    const last = s.split(/\s+/).pop() ?? '';
    return { value: last, expression: null };
  }
  return { value: s, expression: null };
}

function ifxStringType(f: Record<string, unknown>): string {
  const len = Number.parseInt(String(f.length ?? f.size ?? 255), 10) || 255;
  const fixed = ['1', 'true', 'yes'].includes(String(f.fixed_length).toLowerCase());
  if (fixed) return `char(${len})`;
  return len > 255 ? `lvarchar(${len})` : `varchar(${len})`;
}

const ifxDdl: RawDdlDialect = {
  quote: q,
  addColumn: 'ADD',
  supportsOnUpdate: false,
  noBoolean: true,
  constraintName: (n) => shortName(n.toLowerCase(), 128),
  columnType(f) {
    const type = String(f.type);
    if (type === 'id' || type === 'pk') return { sql: 'serial primary key', isPk: true };
    if (type === 'big_id') return { sql: 'bigserial primary key', isPk: true };
    if (type === 'string') return { sql: ifxStringType(f) };
    return {
      sql: standardType(f, {
        float: 'smallfloat', double: 'float', money: 'money(19,4)', text: 'text', json: 'text', jsonb: 'text', binary: 'byte',
        date: 'date', time: 'datetime hour to second', datetime: 'datetime year to second', timestamp: 'datetime year to second',
        timestamp_on_create: 'datetime year to second', timestamp_on_update: 'datetime year to second',
      }),
    };
  },
  expression(e) {
    return /^current[_ ]timestamp(\(\))?$|^now\(\)$/i.test(e.trim()) ? 'CURRENT YEAR TO SECOND' : e;
  },
  alterColumn(table, f, typeSql, def, nullable) {
    return [`ALTER TABLE ${table} MODIFY (${String(f.name)} ${typeSql}${def !== null ? ` DEFAULT ${def}` : ''}${nullable ? '' : ' NOT NULL'})`];
  },
  literal(v) {
    if (typeof v === 'number') return String(v);
    if (typeof v === 'boolean') return v ? '1' : '0';
    return `'${String(v).replace(/'/g, "''")}'`;
  },
  // El nombre de la restricción va al final y solo existe ON DELETE CASCADE.
  foreignKey(table, name, column, refTable, refColumn, onDelete) {
    return `ALTER TABLE ${table} ADD CONSTRAINT FOREIGN KEY (${column}) REFERENCES ${refTable} (${refColumn})${onDelete === 'CASCADE' ? ' ON DELETE CASCADE' : ''} CONSTRAINT ${name}`;
  },
  addUnique: (table, name, column) => `ALTER TABLE ${table} ADD CONSTRAINT UNIQUE (${column}) CONSTRAINT ${name}`,
};

function ifxAdapter(): RawAdapter<IbmConn> {
  const base = ibmAdapter((s) => cliConnString(s, { port: 9089 }));
  return {
    ...base,
    // SERIAL y BIGSERIAL: valor generado por el último INSERT de la sesión.
    async lastId(c) {
      const r = await base.query(c, "SELECT DBINFO('sqlca.sqlerrd1') AS v, DBINFO('bigserial') AS b FROM systables WHERE tabid = 1", []);
      const row = rows(r.rows)[0] ?? {};
      return Number(row.v) || Number(row.b) || null;
    },
  };
}

const RULE: Record<string, string> = { C: 'CASCADE', R: 'RESTRICT', N: 'SET NULL', D: 'SET DEFAULT' };

export const informixDriver: Driver = {
  name: 'informix',
  nativeBoolean: false,
  supportsRoutines: true,
  insertReturning: true,
  rawDdl: ifxDdl,

  now(db: Knex) { return db.raw('CURRENT YEAR TO SECOND'); },

  knexConfig(c: ConnectionInfo) {
    const extra = c as Row;
    return {
      client: customClient('informix', ifxAdapter() as RawAdapter, { paging: 'skipFirst', insertId: 'lastId', bareIdentifiers: true }),
      connection: {
        host: c.host || '127.0.0.1', port: c.port, database: c.database, user: c.username, password: c.password,
        protocol: extra.protocol, options: { ...(c.options ?? {}) },
      },
      pool: { min: 0, max: 10 },
      acquireConnectionTimeout: 15000,
    } as unknown as Knex.Config;
  },

  defaultSchema(c) { return String(c.schema || c.username || 'informix').toLowerCase(); },

  async listTables(db, schema) {
    const r = rows(await db.raw(
      `SELECT tabname, tabtype FROM systables WHERE tabid >= 100 AND tabtype IN ('T', 'V') AND TRIM(owner) = ? ORDER BY tabname`, [schema]));
    return r.map((t): RawTable => ({ name: String(t.tabname).trim(), isView: String(t.tabtype).trim() === 'V', comment: null }));
  },

  async columns(db, schema, table) {
    const tab = rows(await db.raw(`SELECT tabid FROM systables WHERE tabname = ? AND TRIM(owner) = ?`, [table, schema]))[0];
    if (!tab) return [];
    const tabid = Number(tab.tabid);
    const cols = rows(await db.raw(
      `SELECT c.colname, c.colno, c.coltype, c.collength, x.name AS xname
         FROM syscolumns c LEFT JOIN sysxtdtypes x ON x.extended_id = c.extended_id AND c.extended_id > 0
        WHERE c.tabid = ? ORDER BY c.colno`, [tabid]));
    const defs = rows(await db.raw(`SELECT colno, type, default AS def FROM sysdefaults WHERE tabid = ?`, [tabid]));
    const cons = rows(await db.raw(
      `SELECT c.constrtype, i.part1, i.part2 FROM sysconstraints c JOIN sysindexes i ON i.idxname = c.idxname AND i.tabid = c.tabid
        WHERE c.tabid = ? AND c.constrtype IN ('P', 'U')`, [tabid]));
    const idx = rows(await db.raw(
      `SELECT i.idxtype, i.part1, i.part2 FROM sysindexes i WHERE i.tabid = ?
          AND NOT EXISTS (SELECT 1 FROM sysconstraints c WHERE c.idxname = i.idxname AND c.tabid = i.tabid)`, [tabid]));
    const single = (k: Row) => (Number(k.part2) === 0 ? Math.abs(Number(k.part1)) : null);
    const pk = new Set(cons.filter((k) => String(k.constrtype).trim() === 'P').map((k) => Math.abs(Number(k.part1))));
    const uniq = new Set([
      ...cons.filter((k) => String(k.constrtype).trim() === 'U').map(single),
      ...idx.filter((k) => String(k.idxtype).trim() === 'U').map(single),
    ].filter((n) => n !== null));
    const indexed = new Set(idx.filter((k) => String(k.idxtype).trim() !== 'U').map(single).filter((n) => n !== null));
    return cols.map((c): RawColumn => {
      const colno = Number(c.colno);
      const coltype = Number(c.coltype);
      const len = Number(c.collength);
      const dbType = ifxDbType(coltype, len, str(c.xname));
      const def = defs.find((d) => Number(d.colno) === colno);
      const d = ifxDefault(def?.type, def?.def, dbType);
      const base = coltype & 0xff;
      const limits = base === 5 || base === 8
        ? { size: Math.floor(len / 256), precision: Math.floor(len / 256), scale: len % 256 === 255 ? null : len % 256 }
        : [0, 13, 15, 16].includes(base) ? { size: len % 256, precision: null, scale: null }
          : base === 43 ? { size: len, precision: null, scale: null } : { size: null, precision: null, scale: null };
      const col: RawColumn = {
        name: String(c.colname).trim(), dbType, allowNull: (coltype & 0x100) === 0, default: d.value, defaultExpression: d.expression,
        isPrimaryKey: pk.has(colno), isUnique: uniq.has(colno), isIndex: indexed.has(colno),
        autoIncrement: [6, 18, 53].includes(base), comment: null, supportsMultibyte: false, limits,
      };
      const forced = ifxType(dbType);
      if (forced) col.type = forced;
      if (d.expression === 'CURRENT' && dbType.startsWith('datetime year')) col.type = 'timestamp_on_create';
      return col;
    });
  },

  async foreignKeys(db, schema) {
    const r = rows(await db.raw(
      `SELECT t.tabname AS t, t.tabid AS tid, ci.part1 AS cno, pt.tabname AS rt, pt.tabid AS rtid, pi.part1 AS rno, r.delrule, r.updrule
         FROM sysconstraints c
         JOIN systables t ON t.tabid = c.tabid
         JOIN sysreferences r ON r.constrid = c.constrid
         JOIN systables pt ON pt.tabid = r.ptabid
         JOIN sysconstraints pc ON pc.constrid = r.primary
         JOIN sysindexes ci ON ci.idxname = c.idxname AND ci.tabid = c.tabid
         JOIN sysindexes pi ON pi.idxname = pc.idxname AND pi.tabid = pc.tabid
        WHERE c.constrtype = 'R' AND TRIM(t.owner) = ? ORDER BY t.tabname, c.constrname`, [schema]));
    if (!r.length) return [];
    const ids = [...new Set(r.flatMap((f) => [Number(f.tid), Number(f.rtid)]))];
    const names = rows(await db.raw(`SELECT tabid, colno, colname FROM syscolumns WHERE tabid IN (${ids.map(() => '?').join(',')})`, ids));
    const col = (tabid: unknown, colno: unknown) => String(names.find((n) => Number(n.tabid) === Number(tabid) && Number(n.colno) === Math.abs(Number(colno)))?.colname ?? '').trim();
    return r.map((f): ForeignKey => ({
      table: String(f.t).trim(), column: col(f.tid, f.cno), refTable: String(f.rt).trim(), refColumn: col(f.rtid, f.rno),
      onUpdate: RULE[String(f.updrule ?? 'R').trim()] ?? 'RESTRICT', onDelete: RULE[String(f.delrule).trim()] ?? null,
    }));
  },

  async listRoutines(db, schema, kind) {
    const list = rows(await db.raw(
      `SELECT procid, procname, isproc, retsize FROM sysprocedures WHERE TRIM(owner) = ? AND mode IN ('O', 'R', 'D', 'P') AND internal = 'f' ORDER BY procname`, [schema]));
    const mine = list.filter((r) => (kind === 'procedure') === (String(r.isproc).trim() === 't'));
    if (!mine.length) return [];
    const params = rows(await db.raw(
      `SELECT procid, paramname, paramid, paramtype, paramlen, paramattr FROM sysproccolumns
        WHERE procid IN (${mine.map(() => '?').join(',')}) ORDER BY procid, paramid`, mine.map((r) => r.procid) as never[]));
    return mine.map((r): Routine => {
      const ps = params.filter((p) => Number(p.procid) === Number(r.procid));
      const ret = ps.find((p) => [3, 5].includes(Number(p.paramattr)));
      return {
        name: String(r.procname).trim(),
        returns: ret ? ifxDbType(Number(ret.paramtype), Number(ret.paramlen), null) : null,
        params: ps.filter((p) => [1, 2, 4].includes(Number(p.paramattr))).map((p, i): RoutineParam => ({
          name: String(p.paramname ?? `p${i + 1}`).trim(),
          mode: Number(p.paramattr) === 4 ? 'OUT' : Number(p.paramattr) === 2 ? 'INOUT' : 'IN',
          dbType: ifxDbType(Number(p.paramtype), Number(p.paramlen), null), position: i + 1,
        })),
      };
    });
  },

  async callRoutine(db, _schema, kind, routine, args) {
    const ins = routine.params.filter((p) => p.mode !== 'OUT');
    const vals = ins.map((p) => args[p.name] ?? args[p.name.toLowerCase()] ?? null);
    const marks = vals.map(() => '?').join(', ');
    const r = rows(await db.raw(`EXECUTE ${kind === 'function' ? 'FUNCTION' : 'PROCEDURE'} ${routine.name}(${marks})`, vals as never[]));
    if (kind === 'function') {
      // Una función con RETURN de un valor: la primera columna de la primera fila; con RETURN WITH RESUME, todas.
      if (r.length === 1 && Object.keys(r[0]).length === 1) return Object.values(r[0])[0] ?? null;
      return r;
    }
    return { sets: r.length ? [r] : [], out: {} };
  },
};
