import type { Knex } from '@openfactory/core';
import type { DfType, ForeignKey, RawColumn, RawTable, Routine } from '../types.ts';

/** Conexión resuelta de un servicio SQL (ya con lookups reemplazados y contraseña descifrada). */
export interface ConnectionInfo {
  host?: string;
  port?: number | string;
  database?: string;
  username?: string;
  password?: string;
  schema?: string;
  charset?: string;
  collation?: string;
  timezone?: string;
  modes?: string;
  strict?: boolean;
  unix_socket?: string;
  options?: Record<string, unknown> | null;
  attributes?: Record<string, unknown> | null;
  statements?: string[] | null;
}

export type EngineName =
  | 'sqlite' | 'mysql' | 'pgsql' | 'memsql' | 'sqlsrv' | 'oracle' | 'firebird' | 'ibmdb2' | 'informix' | 'sqlanywhere';

export interface Driver {
  readonly name: EngineName;
  /** El motor tiene booleanos nativos (true/false) en lugar de 0/1. */
  readonly nativeBoolean: boolean;
  readonly supportsRoutines: boolean;
  /** knex devuelve la llave generada con insert(data, pk) (RETURNING, OUTPUT o FINAL TABLE). */
  readonly insertReturning?: boolean;
  /** El cliente no informa filas afectadas: se comprueba la existencia antes de borrar. */
  readonly noRowCount?: boolean;
  /** DDL propio en SQL (motores sin schema builder en knex). */
  readonly rawDdl?: RawDdlDialect;
  /** Preparación única antes de la primera conexión (p. ej. parsers de tipos). */
  prepare?(): Promise<void>;
  /** Expresión de fecha y hora actual para timestamp_on_create/update. */
  now?(db: Knex): Knex.Raw;
  knexConfig(c: ConnectionInfo): Knex.Config;
  /** Esquema efectivo (base en MySQL, "public" en PostgreSQL, vacío en SQLite). */
  defaultSchema(c: ConnectionInfo): string;
  listTables(db: Knex, schema: string): Promise<RawTable[]>;
  columns(db: Knex, schema: string, table: string): Promise<RawColumn[]>;
  /** Todas las llaves foráneas del esquema, en el orden de creación de las tablas. */
  foreignKeys(db: Knex, schema: string, tables: string[]): Promise<ForeignKey[]>;
  listRoutines?(db: Knex, schema: string, kind: 'procedure' | 'function'): Promise<Routine[]>;
  callRoutine?(db: Knex, schema: string, kind: 'procedure' | 'function', routine: Routine, args: Record<string, unknown>): Promise<unknown>;
}

/** extractSimpleType de df-database: tipo DF a partir del tipo nativo. */
export function extractType(dbType: string, size: number | null, scale: number | null): DfType {
  const full = dbType.toLowerCase().trim();
  const t = (full.split('(')[0].split('<')[0]).replace(/\s+unsigned$/, '').trim();
  if (t === 'bit' || t.includes('bool')) return 'boolean';
  if (t === 'decimal' || t === 'numeric' || t === 'percent') return 'decimal';
  if (t.includes('double')) return 'double';
  if (t === 'real' || t.includes('float')) return size === 53 ? 'double' : 'float';
  if (t.includes('money')) return 'money';
  if (['tinyint', 'smallint', 'mediumint', 'int', 'integer', 'serial', 'int2', 'int4', 'smallserial'].includes(t)) {
    return size === 1 ? 'boolean' : 'integer';
  }
  if (['bigint', 'bigserial', 'int8', 'serial8'].includes(t)) return 'bigint';
  if (t.includes('timestamp') || t === 'datetimeoffset') return 'timestamp';
  if (t.includes('datetime')) return 'datetime';
  if (t === 'date') return 'date';
  if (t.includes('time')) return 'time';
  if (t.includes('binary') || t.includes('blob') || t === 'bytea') return 'binary';
  if (t === 'uuid' || t === 'uniqueidentifier') return 'uuid';
  if (t === 'json') return 'json';
  if (t === 'jsonb') return 'jsonb';
  if (t.includes('text') || t === 'clob' || t === 'ntext' || t === 'xml') return 'text';
  if (t.includes('char') || t === 'enum' || t === 'set' || t === 'string' || t === 'character varying' || t === 'character' || t === 'citext') return 'string';
  return 'string';
}

/** extractLimit: tamaño, precisión y escala desde "varchar(120)" o "decimal(10,2)". */
export function extractLimit(dbType: string): { size: number | null; precision: number | null; scale: number | null } {
  const m = /\(([^)]*)\)/.exec(dbType);
  if (!m) return { size: null, precision: null, scale: null };
  const parts = m[1].split(',').map((s) => Number.parseInt(s.trim(), 10));
  if (Number.isNaN(parts[0])) return { size: null, precision: null, scale: null };
  if (parts.length > 1 && !Number.isNaN(parts[1])) return { size: parts[0], precision: parts[0], scale: parts[1] };
  return { size: parts[0], precision: null, scale: null };
}

export function extractFixedLength(dbType: string): boolean {
  const t = dbType.toLowerCase();
  return (t.includes('char') && !t.includes('var')) || t === 'binary';
}

export function extractMultiByte(dbType: string): boolean {
  const t = dbType.toLowerCase();
  return t.includes('national') || t.includes('nchar') || t.includes('nvarchar');
}

/** Convierte el default textual del catálogo al tipo PHP equivalente (formatValueToPhpType). */
export function castDefault(type: DfType, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  let v: unknown = value;
  if (typeof v === 'string') {
    let s = v.trim();
    // Quita comillas y casts de PostgreSQL: 'abc'::character varying
    s = s.replace(/::[a-z ]+(\[\])?$/i, '');
    if (/^'.*'$/s.test(s)) s = s.slice(1, -1).replace(/''/g, "'");
    if (/^null$/i.test(s)) return null;
    v = s;
  }
  switch (type) {
    case 'boolean': return typeof v === 'boolean' ? v : ['1', 'true', 't', 'b\'1\''].includes(String(v).toLowerCase());
    case 'id': case 'reference': case 'integer': case 'smallint': case 'tinyint':
    case 'user_id': case 'user_id_on_create': case 'user_id_on_update': {
      const n = Number.parseInt(String(v), 10);
      return Number.isNaN(n) ? v : n;
    }
    case 'decimal': case 'double': case 'float': case 'money': {
      const n = Number(v);
      return Number.isNaN(n) ? v : n;
    }
    default: return String(v);
  }
}

export function quoteList(values: string[]): string {
  return values.map((v) => `'${v.replace(/'/g, "''")}'`).join(',');
}

/**
 * DDL en SQL para motores cuyo cliente knex no trae schema builder.
 * Cada método recibe la definición de campo con el formato de DreamFactory.
 */
export interface RawDdlDialect {
  quote(name: string): string;
  /** Tipo de columna (con identidad o llave primaria si corresponde). */
  columnType(f: Record<string, unknown>, table: string): { sql: string; isPk?: boolean };
  /** ALTER TABLE ... ADD: palabra que usa el motor ("ADD" o "ADD COLUMN"). */
  addColumn: string;
  /** Sentencias para cambiar tipo, nulos y default de una columna existente. */
  alterColumn(table: string, f: Record<string, unknown>, typeSql: string, def: string | null, nullable: boolean): string[];
  /** Traduce una expresión de default (CURRENT_TIMESTAMP) a la sintaxis del motor. */
  expression?(e: string): string;
  /** Literal SQL de un valor por defecto. */
  literal(v: unknown, type: string): string;
  /** Comentarios de tabla y columna; null si el motor no tiene. */
  comment?(table: string, column: string | null, text: string): string | null;
  /** Nombre de restricción o índice dentro del largo máximo del motor. */
  constraintName(name: string): string;
  /** FOREIGN KEY acepta ON UPDATE. */
  supportsOnUpdate: boolean;
  /** El motor no tiene tipo booleano: se guarda el tipo DF en db_field_extras. */
  noBoolean?: boolean;
  /** Palabra entre DROP y el nombre de la columna ("COLUMN " en DB2). */
  dropColumnWord?: string;
  /** FOREIGN KEY completa cuando la sintaxis difiere (Informix pone el nombre al final). */
  foreignKey?(table: string, name: string, column: string, refTable: string, refColumn: string, onDelete: string | null, onUpdate: string | null): string;
  /** Índice único para columnas que aceptan nulos (DB2 no admite UNIQUE en ellas). */
  nullableUnique?(table: string, name: string, column: string): string;
  /** UNIQUE agregada a una columna existente. */
  addUnique?(table: string, name: string, column: string): string;
  /** Sentencias después de alterar o borrar columnas (REORG de DB2). */
  afterAlter?(table: string): string[];
}

/** Recorta un nombre largo con un hash, como makeConstraintName de DreamFactory. */
export function shortName(name: string, max: number): string {
  if (name.length <= max) return name;
  let h = 0;
  for (const ch of name) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
  const suffix = '_' + h.toString(16);
  return name.slice(0, max - suffix.length) + suffix;
}

/** Tipo SQL estándar para un campo DF; cada motor cambia los que difieren. */
export function standardType(f: Record<string, unknown>, over: Partial<Record<string, string>> = {}): string {
  const type = String(f.type ?? '').toLowerCase();
  const num = (v: unknown) => { const n = Number.parseInt(String(v ?? ''), 10); return Number.isNaN(n) ? undefined : n; };
  const length = num(f.length ?? f.size);
  if (over[type]) return over[type]!.replace('{n}', String(length ?? 255));
  switch (type) {
    case 'string': {
      const fixed = ['1', 'true', 'yes'].includes(String(f.fixed_length).toLowerCase());
      return `${fixed ? 'char' : 'varchar'}(${length ?? 255})`;
    }
    case 'integer': case 'reference': case 'user_id': case 'user_id_on_create': case 'user_id_on_update': return 'integer';
    case 'bigint': return 'bigint';
    case 'smallint': case 'tinyint': return 'smallint';
    case 'boolean': return 'smallint';
    case 'decimal': return `decimal(${num(f.precision) ?? length ?? 10},${num(f.scale) ?? 0})`;
    case 'money': return 'decimal(19,4)';
    case 'float': return 'real';
    case 'double': return 'double precision';
    case 'date': return 'date';
    case 'time': return 'time';
    case 'datetime': case 'timestamp': case 'timestamp_on_create': case 'timestamp_on_update': return 'timestamp';
    case 'uuid': return 'char(36)';
    case 'text': case 'json': case 'jsonb': return 'clob';
    case 'binary': return 'blob';
    default:
      if (f.db_type) return String(f.db_type);
      return 'varchar(255)';
  }
}

export const DEFAULT_ALTER = (q: (s: string) => string) => (table: string, f: Record<string, unknown>, typeSql: string, def: string | null, nullable: boolean): string[] => {
  const n = q(String(f.name));
  return [
    `ALTER TABLE ${q(table)} ALTER COLUMN ${n} SET DATA TYPE ${typeSql}`,
    def === null ? `ALTER TABLE ${q(table)} ALTER COLUMN ${n} DROP DEFAULT` : `ALTER TABLE ${q(table)} ALTER COLUMN ${n} SET DEFAULT ${def}`,
    `ALTER TABLE ${q(table)} ALTER COLUMN ${n} ${nullable ? 'DROP' : 'SET'} NOT NULL`,
  ];
};

/** Fecha de JavaScript al texto que publica DreamFactory según el tipo DF. */
export function formatDate(d: Date, type: string): string {
  const iso = d.toISOString();
  if (type === 'date') return iso.slice(0, 10);
  if (type === 'time') return iso.slice(11, 19);
  return iso.slice(0, 19).replace('T', ' ');
}
