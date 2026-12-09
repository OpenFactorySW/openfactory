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

export interface Driver {
  readonly name: 'sqlite' | 'mysql' | 'pgsql';
  /** El motor tiene booleanos nativos (true/false) en lugar de 0/1. */
  readonly nativeBoolean: boolean;
  readonly supportsRoutines: boolean;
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
