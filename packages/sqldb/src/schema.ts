import { NotFoundException, clusterPublish, type Knex, type Row } from '@openfactory/core';
import type { Driver } from './drivers/common.ts';
import { castDefault, extractFixedLength, extractLimit, extractMultiByte, extractType } from './drivers/common.ts';
import { labelize, pluralize } from './naming.ts';
import type { FieldSchema, ForeignKey, RawColumn, RawTable, RelationSchema, TableSchema } from './types.ts';

/**
 * Lee y arma el esquema de una base en el formato de DreamFactory, con caché por servicio.
 * Combina lo que dice el motor con los "extras" guardados en la base de sistema
 * (db_table_extras, db_field_extras, db_relationship_extras).
 */
export class SchemaManager {
  private tables: RawTable[] | null = null;
  /** Orden del motor (creación), que define el orden de las relaciones. */
  private rawOrder: RawTable[] = [];
  private fks: ForeignKey[] | null = null;
  private described = new Map<string, TableSchema>();

  constructor(
    readonly db: Knex,
    readonly driver: Driver,
    readonly schemaName: string,
    readonly serviceId: number,
    private sysDb: Knex,
  ) {}

  /** Olvida el esquema leído; en modo cluster avisa a los demás procesos. */
  refresh(): void {
    this.refreshLocal();
    clusterPublish('sqldb-schema-refresh', this.serviceId);
  }

  refreshLocal(): void {
    this.tables = null;
    this.fks = null;
    this.described.clear();
  }

  async listTables(refresh = false): Promise<RawTable[]> {
    if (refresh) this.refresh();
    if (!this.tables) {
      this.rawOrder = await this.driver.listTables(this.db, this.schemaName);
      this.tables = [...this.rawOrder].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    }
    return this.tables;
  }

  async tableNames(refresh = false): Promise<string[]> {
    return (await this.listTables(refresh)).map((t) => t.name);
  }

  /** Nombre real de la tabla, sin distinguir mayúsculas; null si no existe. */
  async resolveTable(name: string): Promise<RawTable | null> {
    const list = await this.listTables();
    return list.find((t) => t.name === name) ?? list.find((t) => t.name.toLowerCase() === name.toLowerCase()) ?? null;
  }

  async requireTable(name: string): Promise<RawTable> {
    const t = await this.resolveTable(name);
    if (!t) throw new NotFoundException(`Table "${name}" does not exist in the database.`);
    return t;
  }

  private async foreignKeys(): Promise<ForeignKey[]> {
    if (!this.fks) {
      await this.listTables();
      this.fks = await this.driver.foreignKeys(this.db, this.schemaName, this.rawOrder.map((t) => t.name));
    }
    return this.fks;
  }

  private async extras(table: string): Promise<{ table?: Row; fields: Row[]; relations: Row[] }> {
    const sid = this.serviceId;
    const safe = async (q: Promise<Row[]>) => { try { return await q; } catch { return []; } };
    const [t] = await safe(this.sysDb('db_table_extras').where({ service_id: sid, table }));
    const fields = await safe(this.sysDb('db_field_extras').where({ service_id: sid, table }));
    const relations = await safe(this.sysDb('db_relationship_extras').where({ service_id: sid, table }));
    return { table: t, fields, relations };
  }

  async describe(name: string, refresh = false): Promise<TableSchema> {
    if (refresh) this.refresh();
    const raw = await this.requireTable(name);
    const cached = this.described.get(raw.name);
    if (cached) return cached;
    const cols = await this.driver.columns(this.db, this.schemaName, raw.name);
    const fks = await this.foreignKeys();
    const ex = await this.extras(raw.name);
    const field = cols.map((c) => this.buildField(c, fks.find((f) => f.table === raw.name && f.column === c.name), ex.fields.find((f) => f.field === c.name)));
    const related = await this.buildRelations(raw.name, field, ex.relations);
    const label = (ex.table?.label as string) || labelize(raw.name);
    const schema: TableSchema = {
      alias: (ex.table?.alias as string) ?? null,
      name: raw.name,
      label,
      description: (ex.table?.description as string) ?? raw.comment ?? null,
      native: [],
      plural: (ex.table?.plural as string) || pluralize(label),
      is_view: raw.isView,
      primary_key: field.filter((f) => f.is_primary_key).map((f) => f.name),
      name_field: (ex.table?.name_field as string) ?? null,
      field,
      related,
    };
    this.described.set(raw.name, schema);
    return schema;
  }

  private buildField(c: RawColumn, fk: ForeignKey | undefined, ex: Row | undefined): FieldSchema {
    const { size, precision, scale } = c.limits ?? extractLimit(c.dbType);
    let type = c.type ?? extractType(c.dbType, size, scale);
    if (this.driver.name === 'sqlite' && /^tinyint\(1\)$/i.test(c.dbType)) type = 'boolean';
    if (c.isPrimaryKey && c.autoIncrement && (type === 'integer' || type === 'bigint')) type = type === 'bigint' ? 'big_id' : 'id';
    if (fk && !c.isPrimaryKey) type = 'reference';
    if (ex?.extra_type) type = String(ex.extra_type);
    const def = c.default === null || c.default === undefined ? null : castDefault(type, c.default);
    const allowNull = c.allowNull;
    const required = !allowNull && def === null && !c.autoIncrement && !c.defaultExpression && !['timestamp_on_create', 'timestamp_on_update'].includes(type);
    const parse = (v: unknown) => { if (typeof v !== 'string') return v ?? null; try { return JSON.parse(v); } catch { return v; } };
    return {
      alias: (ex?.alias as string) ?? null,
      name: c.name,
      label: (ex?.label as string) || labelize(c.name),
      description: (ex?.description as string) ?? c.comment ?? null,
      native: [],
      type,
      db_type: c.dbType,
      length: size,
      precision,
      scale,
      default: def,
      required,
      allow_null: allowNull,
      fixed_length: extractFixedLength(c.dbType),
      supports_multibyte: c.supportsMultibyte ?? extractMultiByte(c.dbType),
      auto_increment: c.autoIncrement,
      is_primary_key: c.isPrimaryKey,
      is_unique: c.isUnique,
      is_index: c.isIndex,
      is_foreign_key: !!fk,
      ref_table: fk?.refTable ?? null,
      ref_field: fk?.refColumn ?? null,
      // DreamFactory solo informa las reglas de la llave en la relación, no en el campo.
      ref_on_update: null,
      ref_on_delete: null,
      picklist: parse(ex?.picklist),
      validation: parse(ex?.validation),
      db_function: parse(ex?.db_function),
      is_virtual: !!Number(ex?.is_virtual ?? 0),
      is_aggregate: !!Number(ex?.is_aggregate ?? 0),
    };
  }

  /** Relaciones con los nombres de DreamFactory: {tabla}_by_{columna} y {ref}_by_{junction}. */
  private async buildRelations(table: string, fields: FieldSchema[], extras: Row[]): Promise<RelationSchema[]> {
    const fks = await this.foreignKeys();
    const sid = this.serviceId;
    const rel = (r: Partial<RelationSchema> & Pick<RelationSchema, 'name' | 'type' | 'field' | 'ref_table' | 'ref_field'>): RelationSchema => {
      const ex = extras.find((e) => e.relationship === r.name);
      return {
        alias: (ex?.alias as string) ?? null,
        name: r.name,
        label: (ex?.label as string) || labelize(r.name),
        description: (ex?.description as string) ?? null,
        native: [],
        type: r.type,
        field: r.field,
        is_virtual: false,
        ref_service_id: sid,
        ref_table: r.ref_table,
        ref_field: r.ref_field,
        ref_on_update: r.ref_on_update ?? 'NO ACTION',
        ref_on_delete: r.ref_on_delete ?? 'NO ACTION',
        junction_service_id: r.junction_service_id ?? null,
        junction_table: r.junction_table ?? null,
        junction_field: r.junction_field ?? null,
        junction_ref_field: r.junction_ref_field ?? null,
        always_fetch: !!Number(ex?.always_fetch ?? 0),
        flatten: !!Number(ex?.flatten ?? 0),
        flatten_drop_prefix: !!Number(ex?.flatten_drop_prefix ?? 0),
      };
    };
    const out: RelationSchema[] = [];
    // belongs_to: llaves de esta tabla hacia otras.
    for (const f of fields) {
      const fk = fks.find((k) => k.table === table && k.column === f.name);
      if (!fk) continue;
      out.push(rel({ name: `${fk.refTable}_by_${fk.column}`, type: 'belongs_to', field: fk.column, ref_table: fk.refTable, ref_field: fk.refColumn, ref_on_update: fk.onUpdate, ref_on_delete: fk.onDelete }));
    }
    // has_many y many_many: otras tablas que apuntan a esta.
    for (const fk of fks.filter((k) => k.refTable === table)) {
      for (const other of fks.filter((k) => k.table === fk.table && k.column !== fk.column)) {
        out.push(rel({
          name: `${other.refTable}_by_${fk.table}`, type: 'many_many', field: fk.refColumn, ref_table: other.refTable, ref_field: other.refColumn,
          ref_on_update: other.onUpdate, ref_on_delete: other.onDelete,
          junction_service_id: sid, junction_table: fk.table, junction_field: fk.column, junction_ref_field: other.column,
        }));
      }
      out.push(rel({ name: `${fk.table}_by_${fk.column}`, type: 'has_many', field: fk.refColumn, ref_table: fk.table, ref_field: fk.column, ref_on_update: fk.onUpdate, ref_on_delete: fk.onDelete }));
    }
    const seen = new Set<string>();
    return out.filter((r) => (seen.has(r.name) ? false : (seen.add(r.name), true)));
  }
}
