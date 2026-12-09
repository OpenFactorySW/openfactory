import type { Knex } from '@openfactory/core';
import type { ConnectionInfo, Driver } from './common.ts';
import type { DfType, ForeignKey, RawColumn, RawTable, Routine, RoutineParam } from '../types.ts';

/**
 * SQL Server (y Azure SQL) con el cliente "mssql" de knex sobre tedious, que es JavaScript puro.
 * Escrito desde cero a partir de los catálogos sys.* de SQL Server.
 */

type Row = Record<string, unknown>;

const q = (s: string) => `[${s.replace(/]/g, ']]')}]`;

function rows(r: unknown): Row[] { return Array.isArray(r) ? (r as Row[]) : []; }

/** Tipo nativo con su largo, como lo escribe SQL Server Management Studio: nvarchar(50), decimal(10,2). */
export function mssqlDbType(type: string, maxLength: number, precision: number, scale: number): string {
  const t = type.toLowerCase();
  if (['varchar', 'char', 'varbinary', 'binary'].includes(t)) return `${t}(${maxLength === -1 ? 'max' : maxLength})`;
  if (['nvarchar', 'nchar'].includes(t)) return `${t}(${maxLength === -1 ? 'max' : maxLength / 2})`;
  if (t === 'decimal' || t === 'numeric') return `${t}(${precision},${scale})`;
  if (t === 'float') return precision === 53 ? 'float' : `float(${precision})`;
  return t;
}

function mssqlType(dbType: string): DfType | undefined {
  const t = dbType.toLowerCase();
  if (/^(n?varchar|varbinary)\(max\)$/.test(t)) return t.startsWith('varbinary') ? 'binary' : 'text';
  if (t === 'image') return 'binary';
  if (t === 'tinyint') return 'tinyint';
  if (t === 'smallint') return 'smallint';
  if (t === 'int') return 'integer';
  if (t === 'float') return 'double';
  if (t === 'real') return 'float';
  if (t === 'datetimeoffset') return 'timestamp';
  if (t.startsWith('datetime') || t === 'smalldatetime') return 'datetime';
  if (t === 'timestamp' || t === 'rowversion') return 'binary';
  return undefined;
}

/** Quita los paréntesis y el prefijo N de los defaults de sys.default_constraints: ((0)), (N'abc'). */
export function mssqlDefault(def: string | null): { value: unknown; expression: string | null } {
  if (def == null) return { value: null, expression: null };
  let s = def.trim();
  while (s.startsWith('(') && s.endsWith(')')) s = s.slice(1, -1).trim();
  if (/^N?'.*'$/s.test(s)) return { value: s.replace(/^N/, '').slice(1, -1).replace(/''/g, "'"), expression: null };
  if (/^-?\d+(\.\d+)?$/.test(s)) return { value: s, expression: null };
  if (/^null$/i.test(s)) return { value: null, expression: null };
  return { value: null, expression: s };
}

const RULES: Record<string, string> = { NO_ACTION: 'NO ACTION', CASCADE: 'CASCADE', SET_NULL: 'SET NULL', SET_DEFAULT: 'SET DEFAULT' };

export const sqlsrvDriver: Driver = {
  name: 'sqlsrv',
  nativeBoolean: false,
  supportsRoutines: true,
  insertReturning: true,

  knexConfig(c: ConnectionInfo) {
    const opts = (c.options ?? {}) as Row;
    const extra = c as unknown as Row;
    const statements = [...(c.statements ?? [])];
    return {
      client: 'mssql',
      connection: {
        server: String(c.host ?? 'localhost'),
        port: c.port ? Number(c.port) : 1433,
        user: c.username, password: c.password, database: c.database,
        options: {
          encrypt: extra.encrypt != null ? !!extra.encrypt : false,
          trustServerCertificate: extra.trust_server_certificate != null ? !!extra.trust_server_certificate : true,
          appName: (extra.appname as string) || 'OpenFactory',
          // Fechas sin zona: se leen y escriben tal cual (UTC en ambos sentidos).
          useUTC: true,
          ...(opts as object),
        },
      } as unknown as Knex.MsSqlConnectionConfig,
      pool: {
        min: 0, max: 10,
        afterCreate: (conn: unknown, done: (e: Error | null, c: unknown) => void) => {
          if (!statements.length) return done(null, conn);
          // tedious ejecuta las sentencias iniciales con execSql.
          const tedious = conn as { execSql(r: unknown): void };
          import('tedious').then(({ Request }) => {
            const run = (i: number): void => {
              if (i >= statements.length) return done(null, conn);
              tedious.execSql(new Request(statements[i], (e: Error | null | undefined) => (e ? done(e, conn) : run(i + 1))));
            };
            run(0);
          }, (e: Error) => done(e, conn));
        },
      },
      acquireConnectionTimeout: 15000,
    };
  },

  defaultSchema(c) { return c.schema && c.schema !== 'default' ? c.schema : 'dbo'; },

  async listTables(db, schema) {
    const r = rows(await db.raw(
      `SELECT o.name AS name, o.type AS type, CAST(ep.value AS nvarchar(4000)) AS comment
         FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id
         LEFT JOIN sys.extended_properties ep ON ep.major_id = o.object_id AND ep.minor_id = 0 AND ep.class = 1 AND ep.name = 'MS_Description'
        WHERE s.name = ? AND o.type IN ('U', 'V') AND o.is_ms_shipped = 0
        ORDER BY o.name`, [schema]));
    return r.map((t): RawTable => ({ name: String(t.name), isView: String(t.type).trim() === 'V', comment: (t.comment as string) ?? null }));
  },

  async columns(db, schema, table) {
    const cols = rows(await db.raw(
      `SELECT c.name AS name, t.name AS type, c.max_length AS max_length, c.precision AS prec, c.scale AS scale,
              c.is_nullable AS nullable, c.is_identity AS ident, c.is_computed AS computed, dc.definition AS def,
              CAST(ep.value AS nvarchar(4000)) AS comment
         FROM sys.columns c
         JOIN sys.objects o ON o.object_id = c.object_id JOIN sys.schemas s ON s.schema_id = o.schema_id
         JOIN sys.types t ON t.user_type_id = c.user_type_id
         LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
         LEFT JOIN sys.extended_properties ep ON ep.major_id = c.object_id AND ep.minor_id = c.column_id AND ep.class = 1 AND ep.name = 'MS_Description'
        WHERE s.name = ? AND o.name = ?
        ORDER BY c.column_id`, [schema, table]));
    const idx = rows(await db.raw(
      `SELECT i.index_id AS id, i.is_primary_key AS pk, i.is_unique AS uq, i.is_unique_constraint AS uc, c.name AS col,
              (SELECT COUNT(*) FROM sys.index_columns x WHERE x.object_id = i.object_id AND x.index_id = i.index_id AND x.is_included_column = 0) AS n
         FROM sys.indexes i
         JOIN sys.objects o ON o.object_id = i.object_id JOIN sys.schemas s ON s.schema_id = o.schema_id
         JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.is_included_column = 0
         JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
        WHERE s.name = ? AND o.name = ?`, [schema, table]));
    const pk = new Set(idx.filter((i) => i.pk).map((i) => String(i.col)));
    const uniq = new Set(idx.filter((i) => !i.pk && (i.uq || i.uc) && Number(i.n) === 1).map((i) => String(i.col)));
    const indexed = new Set(idx.filter((i) => !i.pk && !i.uq && Number(i.n) === 1).map((i) => String(i.col)));
    return cols.map((c): RawColumn => {
      const dbType = mssqlDbType(String(c.type), Number(c.max_length), Number(c.prec), Number(c.scale));
      const d = mssqlDefault((c.def as string) ?? null);
      const col: RawColumn = {
        name: String(c.name), dbType, allowNull: !!c.nullable, default: d.value, defaultExpression: d.expression,
        isPrimaryKey: pk.has(String(c.name)), isUnique: uniq.has(String(c.name)), isIndex: indexed.has(String(c.name)),
        autoIncrement: !!c.ident, comment: (c.comment as string) ?? null,
        supportsMultibyte: /^n(var)?char|^ntext/i.test(dbType),
      };
      const forced = mssqlType(dbType);
      if (forced) col.type = forced;
      if (d.expression && /^(getdate|getutcdate|sysdatetime|sysutcdatetime|current_timestamp)/i.test(d.expression) && /date|time/i.test(dbType)) {
        col.type = 'timestamp_on_create';
      }
      return col;
    });
  },

  async foreignKeys(db, schema) {
    const r = rows(await db.raw(
      `SELECT tp.name AS t, cp.name AS c, tr.name AS rt, cr.name AS rc,
              fk.update_referential_action_desc AS upd, fk.delete_referential_action_desc AS del
         FROM sys.foreign_keys fk
         JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
         JOIN sys.tables tp ON tp.object_id = fk.parent_object_id
         JOIN sys.schemas s ON s.schema_id = tp.schema_id
         JOIN sys.columns cp ON cp.object_id = fkc.parent_object_id AND cp.column_id = fkc.parent_column_id
         JOIN sys.tables tr ON tr.object_id = fk.referenced_object_id
         JOIN sys.columns cr ON cr.object_id = fkc.referenced_object_id AND cr.column_id = fkc.referenced_column_id
        WHERE s.name = ?
        ORDER BY tp.name, fk.name, fkc.constraint_column_id`, [schema]));
    return r.map((f): ForeignKey => ({
      table: String(f.t), column: String(f.c), refTable: String(f.rt), refColumn: String(f.rc),
      onUpdate: RULES[String(f.upd)] ?? null, onDelete: RULES[String(f.del)] ?? null,
    }));
  },

  async listRoutines(db, schema, kind) {
    const types = kind === 'procedure' ? "('P')" : "('FN','IF','TF')";
    const list = rows(await db.raw(
      `SELECT o.object_id AS id, o.name AS name, o.type AS type FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id
        WHERE s.name = ? AND o.type IN ${types} AND o.is_ms_shipped = 0 ORDER BY o.name`, [schema]));
    if (!list.length) return [];
    const params = rows(await db.raw(
      `SELECT p.object_id AS id, p.name AS name, p.parameter_id AS pos, p.is_output AS output, t.name AS type,
              p.max_length AS max_length, p.precision AS prec, p.scale AS scale
         FROM sys.parameters p JOIN sys.types t ON t.user_type_id = p.user_type_id
         JOIN sys.objects o ON o.object_id = p.object_id JOIN sys.schemas s ON s.schema_id = o.schema_id
        WHERE s.name = ? ORDER BY p.object_id, p.parameter_id`, [schema]));
    return list.map((r): Routine => {
      const mine = params.filter((p) => p.id === r.id);
      const ret = mine.find((p) => Number(p.pos) === 0);
      const type = String(r.type).trim();
      return {
        name: String(r.name),
        returns: type === 'FN' ? (ret ? mssqlDbType(String(ret.type), Number(ret.max_length), Number(ret.prec), Number(ret.scale)) : null) : type === 'P' ? null : 'TABLE',
        params: mine.filter((p) => Number(p.pos) > 0).map((p): RoutineParam => ({
          name: String(p.name).replace(/^@/, ''),
          // SQL Server no distingue OUT de INOUT: un parámetro OUTPUT también recibe valor.
          mode: p.output ? 'INOUT' : 'IN',
          dbType: mssqlDbType(String(p.type), Number(p.max_length), Number(p.prec), Number(p.scale)),
          position: Number(p.pos),
        })),
      };
    });
  },

  async callRoutine(db, schema, kind, routine, args) {
    const name = `${q(schema)}.${q(routine.name)}`;
    const vals = routine.params.map((p) => args[p.name] ?? null);
    if (kind === 'function') {
      if (routine.returns === 'TABLE') return rows(await db.raw(`SELECT * FROM ${name}(${vals.map(() => '?').join(',')})`, vals as never[]));
      const r = rows(await db.raw(`SELECT ${name}(${vals.map(() => '?').join(',')}) AS ${q(routine.name)}`, vals as never[]));
      return r[0]?.[routine.name] ?? null;
    }
    const outs = routine.params.filter((p) => p.mode !== 'IN');
    const decl = outs.map((p) => `DECLARE @of_${p.name} ${p.dbType} = ?;`).join(' ');
    const bind: unknown[] = outs.map((p) => args[p.name] ?? null);
    const parts = routine.params.map((p) => {
      if (p.mode === 'IN') { bind.push(args[p.name] ?? null); return `@${p.name} = ?`; }
      return `@${p.name} = @of_${p.name} OUTPUT`;
    });
    const tail = outs.length ? ` SELECT 1 AS [__of_out], ${outs.map((p) => `@of_${p.name} AS ${q(p.name)}`).join(', ')};` : '';
    const all = rows(await db.raw(`${decl} EXEC ${name} ${parts.join(', ')};${tail}`, bind as never[]));
    // tedious junta las filas de todos los conjuntos; la fila marcada trae los parámetros de salida.
    const outRow = all.find((r) => '__of_out' in r);
    const data = all.filter((r) => !('__of_out' in r));
    const out: Row = {};
    if (outRow) for (const p of outs) out[p.name] = outRow[p.name] ?? null;
    return { sets: data.length ? [data] : [], out };
  },
};
