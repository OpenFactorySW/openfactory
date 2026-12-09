import type { Knex } from '@openfactory/core';
import type { ConnectionInfo, Driver } from './common.ts';
import type { DfType, ForeignKey, RawColumn, RawTable, Routine, RoutineParam } from '../types.ts';

/**
 * Oracle Database con el cliente "oracledb" de knex en modo Thin (JavaScript puro, sin Instant Client).
 * Escrito desde cero a partir de las vistas ALL_* del diccionario de datos.
 */

type Row = Record<string, unknown>;

const q = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** Filas con las claves en minúscula (Oracle devuelve los alias sin comillas en mayúscula). */
function rows(r: unknown): Row[] {
  return (Array.isArray(r) ? r : []).map((x) => Object.fromEntries(Object.entries(x as Row).map(([k, v]) => [k.toLowerCase(), v])));
}

/** Tipo nativo en minúscula con su largo: varchar2(50), number(10,2), timestamp(6). */
export function oracleDbType(c: Row): string {
  const t = String(c.type).toLowerCase();
  const len = Number(c.char_length) || Number(c.len);
  if (['varchar2', 'nvarchar2', 'char', 'nchar'].includes(t)) return `${t}(${len})`;
  if (t === 'raw') return `raw(${Number(c.len)})`;
  if (t === 'number') {
    if (c.prec == null) return c.scale === 0 || c.scale === '0' ? 'integer' : 'number';
    return Number(c.scale) ? `number(${c.prec},${c.scale})` : `number(${c.prec})`;
  }
  if (t === 'float') return c.prec != null ? `float(${c.prec})` : 'float';
  return t;
}

/** Tipo DF según el tipo Oracle. */
export function oracleType(dbType: string): DfType | undefined {
  const t = dbType.toLowerCase();
  const m = /^number\((\d+)(?:,(\d+))?\)$/.exec(t);
  if (m) {
    const p = Number(m[1]); const s = Number(m[2] ?? 0);
    if (s > 0) return 'decimal';
    if (p === 1) return 'boolean';
    if (p <= 5) return 'smallint';
    if (p <= 10) return 'integer';
    return 'bigint';
  }
  if (t === 'integer') return 'integer';
  if (t === 'number') return 'decimal';
  if (t.startsWith('float') || t === 'binary_double') return 'double';
  if (t === 'binary_float') return 'float';
  if (t === 'date') return 'date';
  if (/^timestamp(\(\d\))? with (local )?time zone$/.test(t)) return 'timestamp';
  if (t.startsWith('timestamp')) return 'datetime';
  if (t === 'clob' || t === 'nclob' || t === 'long') return 'text';
  if (t === 'blob' || t.startsWith('raw') || t === 'long raw' || t === 'bfile') return 'binary';
  if (t === 'json') return 'json';
  return undefined;
}

function oracleDefault(def: unknown): { value: unknown; expression: string | null } {
  if (def == null) return { value: null, expression: null };
  const s = String(def).trim();
  if (!s || /^null$/i.test(s)) return { value: null, expression: null };
  if (/^'.*'$/s.test(s)) return { value: s.slice(1, -1).replace(/''/g, "'"), expression: null };
  if (/^-?\d+(\.\d+)?$/.test(s)) return { value: s, expression: null };
  return { value: null, expression: s };
}

/** Tipo de bind de oracledb para un parámetro de salida. */
function outBind(oracledb: Row, dbType: string): Row {
  const t = dbType.toLowerCase();
  if (t.includes('ref cursor')) return { dir: oracledb.BIND_OUT, type: oracledb.CURSOR };
  if (/^(number|integer|float|binary_)/.test(t)) return { type: oracledb.NUMBER };
  return { type: oracledb.STRING, maxSize: 32767 };
}

export const oracleDriver: Driver = {
  name: 'oracle',
  nativeBoolean: false,
  supportsRoutines: true,
  insertReturning: true,

  async prepare() {
    // Fechas y CLOB como texto, con el formato de la sesión (NLS_DATE_FORMAT), igual que PDO_OCI.
    const oracledb = ((await import('oracledb' as string)) as { default: Row }).default;
    oracledb.fetchAsString = [oracledb.DATE, oracledb.CLOB];
  },

  knexConfig(c: ConnectionInfo) {
    const x = c as unknown as Row;
    const port = c.port ? Number(c.port) : 1521;
    let connectString = (x.tns as string) || '';
    if (!connectString) {
      connectString = x.sid
        ? `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${c.host})(PORT=${port}))(CONNECT_DATA=(SID=${x.sid})))`
        : `${c.host}:${port}/${(x.service_name as string) || c.database || ''}`;
    }
    const statements = [
      "ALTER SESSION SET NLS_DATE_FORMAT = 'YYYY-MM-DD HH24:MI:SS'",
      "ALTER SESSION SET NLS_TIMESTAMP_FORMAT = 'YYYY-MM-DD HH24:MI:SS'",
      "ALTER SESSION SET NLS_TIMESTAMP_TZ_FORMAT = 'YYYY-MM-DD HH24:MI:SS TZH:TZM'",
      "ALTER SESSION SET NLS_NUMERIC_CHARACTERS = '.,'",
      ...(c.schema && c.schema !== 'default' ? [`ALTER SESSION SET CURRENT_SCHEMA = ${q(c.schema)}`] : []),
      ...(c.statements ?? []),
    ];
    return {
      client: 'oracledb',
      connection: { user: c.username, password: c.password, connectString, ...(c.options ?? {}) } as Knex.OracleDbConnectionConfig,
      pool: {
        min: 0, max: 10,
        afterCreate: (conn: { execute(s: string): Promise<unknown> }, done: (e: Error | null, c: unknown) => void) => {
          const run = (i: number): void => {
            if (i >= statements.length) return done(null, conn);
            conn.execute(statements[i]).then(() => run(i + 1), (e: Error) => done(e, conn));
          };
          run(0);
        },
      },
      acquireConnectionTimeout: 15000,
    } as Knex.Config;
  },

  defaultSchema(c) { return c.schema && c.schema !== 'default' ? c.schema : String(c.username ?? '').toUpperCase(); },

  async listTables(db, schema) {
    const r = rows(await db.raw(
      `SELECT t.table_name AS name, 'T' AS kind, c.comments AS comm FROM all_tables t
         LEFT JOIN all_tab_comments c ON c.owner = t.owner AND c.table_name = t.table_name
        WHERE t.owner = ? AND t.nested = 'NO' AND t.secondary = 'N' AND t.table_name NOT LIKE 'BIN$%' AND t.iot_type IS NULL
       UNION ALL
       SELECT v.view_name, 'V', c.comments FROM all_views v
         LEFT JOIN all_tab_comments c ON c.owner = v.owner AND c.table_name = v.view_name
        WHERE v.owner = ?
       ORDER BY 1`, [schema, schema]));
    return r.map((t): RawTable => ({ name: String(t.name), isView: t.kind === 'V', comment: (t.comm as string) ?? null }));
  },

  async columns(db, schema, table) {
    const cols = rows(await db.raw(
      `SELECT c.column_name AS name, c.data_type AS type, c.data_length AS len, c.char_length AS char_length,
              c.data_precision AS prec, c.data_scale AS scale, c.nullable AS nullable, c.data_default AS def,
              c.identity_column AS ident, cc.comments AS comm
         FROM all_tab_columns c
         LEFT JOIN all_col_comments cc ON cc.owner = c.owner AND cc.table_name = c.table_name AND cc.column_name = c.column_name
        WHERE c.owner = ? AND c.table_name = ? ORDER BY c.column_id`, [schema, table]));
    const cons = rows(await db.raw(
      `SELECT ac.constraint_type AS t, acc.column_name AS col,
              (SELECT COUNT(*) FROM all_cons_columns x WHERE x.owner = ac.owner AND x.constraint_name = ac.constraint_name) AS n
         FROM all_constraints ac
         JOIN all_cons_columns acc ON acc.owner = ac.owner AND acc.constraint_name = ac.constraint_name
        WHERE ac.owner = ? AND ac.table_name = ? AND ac.constraint_type IN ('P', 'U')`, [schema, table]));
    const idx = rows(await db.raw(
      `SELECT ic.column_name AS col FROM all_indexes i
         JOIN all_ind_columns ic ON ic.index_owner = i.owner AND ic.index_name = i.index_name
        WHERE i.table_owner = ? AND i.table_name = ? AND i.uniqueness = 'NONUNIQUE'
          AND (SELECT COUNT(*) FROM all_ind_columns x WHERE x.index_owner = i.owner AND x.index_name = i.index_name) = 1`, [schema, table]));
    const pk = new Set(cons.filter((k) => k.t === 'P').map((k) => String(k.col)));
    const uniq = new Set(cons.filter((k) => k.t === 'U' && Number(k.n) === 1).map((k) => String(k.col)));
    const indexed = new Set(idx.map((i) => String(i.col)));
    return cols.map((c): RawColumn => {
      const dbType = oracleDbType(c);
      const ident = String(c.ident) === 'YES';
      const d = ident ? { value: null, expression: null } : oracleDefault(c.def);
      const col: RawColumn = {
        name: String(c.name), dbType, allowNull: c.nullable === 'Y', default: d.value, defaultExpression: d.expression,
        isPrimaryKey: pk.has(String(c.name)), isUnique: uniq.has(String(c.name)), isIndex: indexed.has(String(c.name)),
        autoIncrement: ident, comment: (c.comm as string) ?? null,
        supportsMultibyte: /^n(var)?char|^nclob/i.test(dbType),
      };
      const forced = oracleType(dbType);
      if (forced) col.type = forced;
      if (d.expression && /^(current_timestamp|systimestamp|sysdate|localtimestamp)/i.test(d.expression)) col.type = 'timestamp_on_create';
      return col;
    });
  },

  async foreignKeys(db, schema) {
    const r = rows(await db.raw(
      `SELECT c.table_name AS t, cc.column_name AS c, rc.table_name AS rt, rcc.column_name AS rc, c.delete_rule AS del
         FROM all_constraints c
         JOIN all_cons_columns cc ON cc.owner = c.owner AND cc.constraint_name = c.constraint_name
         JOIN all_constraints rc ON rc.owner = c.r_owner AND rc.constraint_name = c.r_constraint_name
         JOIN all_cons_columns rcc ON rcc.owner = rc.owner AND rcc.constraint_name = rc.constraint_name AND rcc.position = cc.position
        WHERE c.owner = ? AND c.constraint_type = 'R'
        ORDER BY c.table_name, c.constraint_name, cc.position`, [schema]));
    return r.map((f): ForeignKey => ({
      table: String(f.t), column: String(f.c), refTable: String(f.rt), refColumn: String(f.rc),
      // Oracle no tiene ON UPDATE.
      onUpdate: 'NO ACTION', onDelete: f.del ? String(f.del) : 'NO ACTION',
    }));
  },

  async listRoutines(db, schema, kind) {
    const list = rows(await db.raw(
      `SELECT object_name AS name FROM all_procedures
        WHERE owner = ? AND object_type = ? AND procedure_name IS NULL ORDER BY object_name`, [schema, kind === 'procedure' ? 'PROCEDURE' : 'FUNCTION']));
    if (!list.length) return [];
    const args = rows(await db.raw(
      `SELECT object_name AS routine, argument_name AS name, position AS pos, in_out AS mode, data_type AS type
         FROM all_arguments WHERE owner = ? AND package_name IS NULL AND data_level = 0
        ORDER BY object_name, position`, [schema]));
    return list.map((r): Routine => {
      const mine = args.filter((a) => a.routine === r.name);
      const ret = mine.find((a) => Number(a.pos) === 0 && a.name == null);
      return {
        name: String(r.name),
        returns: ret ? String(ret.type).toLowerCase() : null,
        params: mine.filter((a) => Number(a.pos) > 0 && a.name != null).map((a): RoutineParam => ({
          name: String(a.name),
          mode: a.mode === 'OUT' ? 'OUT' : a.mode === 'IN/OUT' ? 'INOUT' : 'IN',
          dbType: String(a.type).toLowerCase(),
          position: Number(a.pos),
        })),
      };
    });
  },

  async callRoutine(db, schema, kind, routine, args) {
    const name = `${q(schema)}.${q(routine.name)}`;
    const oracledb = ((await import('oracledb' as string)) as { default: Row }).default;
    const client = (db as unknown as { client: { acquireConnection(): Promise<unknown>; releaseConnection(c: unknown): Promise<void> } }).client;
    const conn = (await client.acquireConnection()) as {
      execute(sql: string, binds?: unknown, opts?: unknown): Promise<{ rows?: Row[]; outBinds?: Row }>;
    };
    try {
      const pick = (p: RoutineParam): unknown => args[p.name] ?? args[p.name.toLowerCase()] ?? null;
      if (kind === 'function') {
        const binds: Row = {};
        routine.params.forEach((p, i) => { binds[`p${i}`] = pick(p); });
        const list = routine.params.map((_, i) => `:p${i}`).join(', ');
        const isTable = /table|cursor/.test(String(routine.returns ?? ''));
        const sql = isTable ? `SELECT * FROM TABLE(${name}(${list}))` : `SELECT ${name}(${list}) AS "v" FROM dual`;
        const r = await conn.execute(sql, binds, { outFormat: oracledb.OUT_FORMAT_OBJECT });
        if (isTable) return r.rows ?? [];
        return (r.rows?.[0] as Row | undefined)?.v ?? null;
      }
      const binds: Row = {};
      const parts = routine.params.map((p, i) => {
        const key = `p${i}`;
        if (p.mode === 'IN') binds[key] = pick(p);
        else binds[key] = { ...outBind(oracledb, p.dbType), dir: p.mode === 'OUT' ? oracledb.BIND_OUT : oracledb.BIND_INOUT, ...(p.mode === 'INOUT' ? { val: pick(p) } : {}) };
        return `${q(p.name)} => :${key}`;
      });
      const r = await conn.execute(`BEGIN ${name}(${parts.join(', ')}); END;`, binds, { outFormat: oracledb.OUT_FORMAT_OBJECT });
      const out: Row = {};
      const sets: Row[][] = [];
      for (const [i, p] of routine.params.entries()) {
        if (p.mode === 'IN') continue;
        const v = r.outBinds?.[`p${i}`];
        // Un REF CURSOR de salida es un conjunto de resultados.
        if (v && typeof v === 'object' && typeof (v as { getRows?: unknown }).getRows === 'function') {
          const rs = v as { getRows(): Promise<Row[]>; close(): Promise<void> };
          sets.push(await rs.getRows());
          await rs.close();
        } else out[p.name] = v ?? null;
      }
      return { sets, out };
    } finally {
      await client.releaseConnection(conn);
    }
  },
};
