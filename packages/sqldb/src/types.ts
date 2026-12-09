/**
 * Esquema de tablas en el mismo formato que publica DreamFactory en _schema
 * (TableSchema, ColumnSchema y RelationSchema de df-database).
 */

export type DfType =
  | 'id' | 'big_id' | 'reference' | 'user_id' | 'user_id_on_create' | 'user_id_on_update'
  | 'boolean' | 'integer' | 'bigint' | 'smallint' | 'tinyint' | 'decimal' | 'double' | 'float' | 'money'
  | 'string' | 'text' | 'binary' | 'uuid' | 'json' | 'jsonb'
  | 'date' | 'time' | 'datetime' | 'timestamp' | 'timestamp_on_create' | 'timestamp_on_update'
  | string;

export interface FieldSchema {
  alias: string | null;
  name: string;
  label: string;
  description: string | null;
  native: unknown[];
  type: DfType;
  db_type: string;
  length: number | null;
  precision: number | null;
  scale: number | null;
  default: unknown;
  required: boolean;
  allow_null: boolean;
  fixed_length: boolean;
  supports_multibyte: boolean;
  auto_increment: boolean;
  is_primary_key: boolean;
  is_unique: boolean;
  is_index: boolean;
  is_foreign_key: boolean;
  ref_table: string | null;
  ref_field: string | null;
  ref_on_update: string | null;
  ref_on_delete: string | null;
  picklist: unknown;
  validation: unknown;
  db_function: unknown;
  is_virtual: boolean;
  is_aggregate: boolean;
}

export interface RelationSchema {
  alias: string | null;
  name: string;
  label: string;
  description: string | null;
  native: unknown[];
  type: 'belongs_to' | 'has_many' | 'many_many' | 'has_one';
  field: string;
  is_virtual: boolean;
  ref_service_id: number;
  ref_table: string;
  ref_field: string;
  ref_on_update: string | null;
  ref_on_delete: string | null;
  junction_service_id: number | null;
  junction_table: string | null;
  junction_field: string | null;
  junction_ref_field: string | null;
  always_fetch: boolean;
  flatten: boolean;
  flatten_drop_prefix: boolean;
}

export interface TableSchema {
  alias: string | null;
  name: string;
  label: string;
  description: string | null;
  native: unknown[];
  plural: string;
  is_view: boolean;
  primary_key: string[];
  name_field: string | null;
  field: FieldSchema[];
  related: RelationSchema[];
  constraints?: Record<string, unknown>;
  access?: number;
}

/** Llave foránea leída del catálogo del motor. */
export interface ForeignKey {
  table: string;
  column: string;
  refTable: string;
  refColumn: string;
  onUpdate: string | null;
  onDelete: string | null;
}

/** Columna tal como la entrega cada driver, antes de completar el formato DF. */
export interface RawColumn {
  name: string;
  dbType: string;
  allowNull: boolean;
  default: unknown;
  /** El default es una expresión (CURRENT_TIMESTAMP...) y no un valor. */
  defaultExpression?: string | null;
  isPrimaryKey: boolean;
  isUnique: boolean;
  isIndex: boolean;
  autoIncrement: boolean;
  supportsMultibyte?: boolean;
  comment?: string | null;
  /** Tipo DF forzado por el driver (p. ej. timestamp_on_update en MySQL). */
  type?: DfType;
  /** Largo, precisión y escala informados por el driver cuando db_type no los lleva (Firebird). */
  limits?: { size: number | null; precision: number | null; scale: number | null };
}

export interface RawTable { name: string; isView: boolean; comment?: string | null }

export interface RoutineParam { name: string; mode: 'IN' | 'OUT' | 'INOUT'; dbType: string; position: number }
export interface Routine { name: string; returns?: string | null; params: RoutineParam[] }

/** Conjuntos de tipos DF. */
export const INTEGER_TYPES = new Set(['id', 'reference', 'integer', 'smallint', 'tinyint', 'user_id', 'user_id_on_create', 'user_id_on_update']);
export const STRING_INT_TYPES = new Set(['bigint', 'big_id']);
export const FLOAT_TYPES = new Set(['decimal', 'double', 'float', 'money']);
export const TIMESTAMP_AUTO = new Set(['timestamp_on_create', 'timestamp_on_update']);
