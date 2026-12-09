import { BadRequestException, type Knex, type Row } from '@openfactory/core';
import type { SqlConnection } from './connection.ts';
import type { FieldSchema, TableSchema } from './types.ts';
import type { RawDdlDialect } from './drivers/common.ts';

/**
 * Creación y cambio de tablas a partir de definiciones con el formato de DreamFactory
 * (POST/PATCH en _schema), usando el schema builder de knex para cada motor.
 */

const EXTRA_TYPES = new Set(['timestamp_on_create', 'timestamp_on_update', 'user_id', 'user_id_on_create', 'user_id_on_update']);
/** Atributos de un campo que cambian la columna física (los demás solo van a db_field_extras). */
const PHYSICAL = ['type', 'db_type', 'length', 'size', 'precision', 'scale', 'allow_null', 'default', 'is_unique', 'is_index', 'fixed_length'];

function bool(v: unknown, def = false): boolean {
  if (v === undefined || v === null || v === '') return def;
  if (typeof v === 'string') return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
  return !!v;
}

function num(v: unknown): number | undefined {
  const n = Number.parseInt(String(v ?? ''), 10);
  return Number.isNaN(n) ? undefined : n;
}

export class Ddl {
  constructor(private conn: SqlConnection, private sysDb: Knex) {}

  private get db(): Knex { return this.conn.db; }
  private get engine(): string { return this.conn.driver.name; }
  private get raw(): RawDdlDialect | undefined { return this.conn.driver.rawDdl; }

  // ------------------------------------------------------------ DDL en SQL (rawDdl)

  /** Definición SQL de una columna: tipo, default, nulos, llave primaria y único. */
  private rawColumnSql(table: string, f: Row, forAlter = false): { sql: string; typeSql: string; def: string | null; nullable: boolean } {
    const d = this.raw!;
    const type = String(f.type ?? (f.db_type ? '' : 'string')).toLowerCase();
    if (!type && !f.db_type) throw new BadRequestException(`Invalid schema detected - no type or db_type element detected for field '${String(f.name)}'.`);
    const { sql: typeSql, isPk } = d.columnType({ ...f, type }, table);
    if (isPk) return { sql: `${d.quote(String(f.name))} ${typeSql}`, typeSql, def: null, nullable: false };
    let def: string | null = null;
    let dv = f.default;
    if ((type === 'timestamp_on_create' || type === 'timestamp_on_update') && (dv === undefined || dv === null)) dv = { expression: 'CURRENT_TIMESTAMP' };
    if (dv && typeof dv === 'object' && 'expression' in (dv as Row)) {
      def = String((dv as Row).expression);
      if (d.expression) def = d.expression(def);
    }
    else if (dv !== undefined && dv !== null) def = d.literal(type === 'boolean' ? (bool(dv) ? 1 : 0) : dv, type);
    const nullable = bool(f.allow_null, false);
    let sql = `${d.quote(String(f.name))} ${typeSql}`;
    if (def !== null) sql += ` DEFAULT ${def}`;
    if (!nullable) sql += ' NOT NULL';
    if (!forAlter) {
      if (bool(f.is_primary_key)) sql += ' PRIMARY KEY';
      else if (bool(f.is_unique) && !(nullable && d.nullableUnique)) sql += ' UNIQUE';
    }
    return { sql, typeSql, def, nullable };
  }

  /** Índice único aparte para una columna única que acepta nulos, si el motor lo requiere. */
  private rawNullableUnique(table: string, f: Row): string | null {
    const d = this.raw!;
    if (!d.nullableUnique || !bool(f.is_unique) || bool(f.is_primary_key) || !bool(f.allow_null, false)) return null;
    return d.nullableUnique(table, d.constraintName(`undx_${table}_${String(f.name)}`), String(f.name));
  }

  private rawForeignKey(table: string, f: Row): string | null {
    const isRef = String(f.type ?? '').toLowerCase() === 'reference' || bool(f.is_foreign_key);
    if (!isRef || !f.ref_table) return null;
    const d = this.raw!;
    const name = d.constraintName(`fk_${table}_${String(f.name)}`);
    const onDel = f.ref_on_delete ? String(f.ref_on_delete).toUpperCase() : null;
    const onUpd = f.ref_on_update && d.supportsOnUpdate ? String(f.ref_on_update).toUpperCase() : null;
    if (d.foreignKey) return d.foreignKey(table, name, String(f.name), String(f.ref_table), String(f.ref_field ?? 'id'), onDel, onUpd);
    let sql = `ALTER TABLE ${d.quote(table)} ADD CONSTRAINT ${d.quote(d.constraintName(`fk_${table}_${String(f.name)}`))} FOREIGN KEY (${d.quote(String(f.name))})`
      + ` REFERENCES ${d.quote(String(f.ref_table))} (${d.quote(String(f.ref_field ?? 'id'))})`;
    if (f.ref_on_delete) sql += ` ON DELETE ${String(f.ref_on_delete).toUpperCase()}`;
    if (f.ref_on_update && d.supportsOnUpdate) sql += ` ON UPDATE ${String(f.ref_on_update).toUpperCase()}`;
    return sql;
  }

  private async rawCreate(table: string, def: Row, fields: Row[]): Promise<void> {
    const d = this.raw!;
    const cols = fields.map((f) => this.rawColumnSql(table, { ...f }).sql);
    await this.db.raw(`CREATE TABLE ${d.quote(table)} (${cols.join(', ')})`);
    for (const f of fields) {
      if (!bool(f.is_unique) && bool(f.is_index) && !bool(f.is_primary_key)) {
        await this.db.raw(`CREATE INDEX ${d.quote(d.constraintName(`ndx_${table}_${String(f.name)}`))} ON ${d.quote(table)} (${d.quote(String(f.name))})`);
      }
    }
    for (const f of fields) {
      const un = this.rawNullableUnique(table, f);
      if (un) await this.db.raw(un);
    }
    for (const f of fields) {
      const fk = this.rawForeignKey(table, f);
      if (fk) await this.db.raw(fk);
    }
    await this.rawComments(table, def, fields);
  }

  private async rawComments(table: string, def: Row | null, fields: Row[]): Promise<void> {
    const d = this.raw!;
    if (!d.comment) return;
    const run = async (col: string | null, text: unknown) => {
      if (!text) return;
      const sql = d.comment!(table, col, String(text));
      if (sql) await this.db.raw(sql).catch(() => undefined);
    };
    if (def) await run(null, def.description);
    for (const f of fields) await run(String(f.name), f.description);
  }

  private async rawUpdate(table: string, existing: Map<string, FieldSchema>, add: Row[], change: Row[]): Promise<void> {
    const d = this.raw!;
    for (const f of add) {
      await this.db.raw(`ALTER TABLE ${d.quote(table)} ${d.addColumn} ${this.rawColumnSql(table, { ...f }).sql}`);
      const un = this.rawNullableUnique(table, f);
      if (un) await this.db.raw(un);
      const fk = this.rawForeignKey(table, f);
      if (fk) await this.db.raw(fk);
    }
    for (const f of change) {
      const cur = existing.get(String(f.name).toLowerCase())!;
      const merged: Row = { ...cur, type: cur.type === 'reference' ? 'integer' : cur.type, ...f, length: f.length ?? f.size ?? cur.length };
      if (merged.type === 'id' || merged.type === 'big_id') continue;
      const c = this.rawColumnSql(table, merged, true);
      for (const sql of d.alterColumn(table, { ...merged, name: cur.name }, c.typeSql, c.def, c.nullable)) await this.db.raw(sql);
      const wantUnique = 'is_unique' in f ? bool(f.is_unique) : cur.is_unique;
      if (wantUnique && !cur.is_unique) {
        const un = d.constraintName(`undx_${table}_${cur.name}`);
        await this.db.raw(d.addUnique ? d.addUnique(table, un, cur.name) : `ALTER TABLE ${d.quote(table)} ADD CONSTRAINT ${d.quote(un)} UNIQUE (${d.quote(cur.name)})`);
      }
    }
    if (change.length) for (const sql of d.afterAlter?.(table) ?? []) await this.db.raw(sql);
    await this.rawComments(table, null, [...add, ...change]);
  }

  /** Agrega una columna al table builder según la definición DF. */
  private column(tb: Knex.CreateTableBuilder | Knex.AlterTableBuilder, table: string, f: Row, alter: boolean): void {
    const name = String(f.name);
    const type = String(f.type ?? (f.db_type ? '' : 'string')).toLowerCase();
    const length = num(f.length ?? f.size);
    const precision = num(f.precision);
    const scale = num(f.scale);
    let col: Knex.ColumnBuilder;
    switch (type) {
      case 'id': case 'pk':
        // MySQL: int(11) con signo, como DreamFactory (knex usaría int unsigned).
        if (this.engine === 'mysql' || this.engine === 'memsql') { tb.specificType(name, 'int(11) not null auto_increment primary key'); return; }
        // Oracle 12c+: columna de identidad (knex crearía una secuencia y un trigger).
        if (this.engine === 'oracle') { tb.specificType(name, 'number(10) generated by default on null as identity primary key'); return; }
        col = tb.increments(name, { primaryKey: true });
        break;
      case 'big_id':
        if (this.engine === 'oracle') { tb.specificType(name, 'number(19) generated by default on null as identity primary key'); return; }
        col = tb.bigIncrements(name, { primaryKey: true });
        break;
      case 'string':
        col = bool(f.fixed_length) ? tb.specificType(name, `char(${length ?? 255})`) : tb.string(name, length ?? 255);
        break;
      case 'text': col = this.engine === 'sqlsrv' ? tb.specificType(name, 'nvarchar(max)') : tb.text(name); break;
      case 'integer': case 'user_id': case 'user_id_on_create': case 'user_id_on_update': case 'reference':
        col = (this.engine === 'mysql' || this.engine === 'memsql') && type !== 'integer' ? tb.specificType(name, 'int(11)')
          : this.engine === 'oracle' ? tb.specificType(name, 'number(10)') : tb.integer(name);
        break;
      case 'bigint': col = this.engine === 'oracle' ? tb.specificType(name, 'number(19)') : tb.bigInteger(name); break;
      case 'smallint': col = this.engine === 'oracle' ? tb.specificType(name, 'number(5)') : tb.smallint(name); break;
      case 'tinyint': col = this.engine === 'oracle' ? tb.specificType(name, 'number(3)') : tb.tinyint(name); break;
      case 'boolean':
        col = this.engine === 'pgsql' ? tb.boolean(name) : this.engine === 'sqlsrv' ? tb.specificType(name, 'bit')
          : this.engine === 'oracle' ? tb.specificType(name, 'number(1)') : tb.specificType(name, 'tinyint(1)');
        break;
      case 'decimal': {
        const p = precision ?? length ?? 10;
        const sc = scale ?? 0;
        col = this.engine === 'sqlite' ? tb.specificType(name, `decimal(${p},${sc})`) : tb.decimal(name, p, sc);
        break;
      }
      case 'money': col = this.engine === 'sqlite' ? tb.specificType(name, 'decimal(19,4)') : tb.decimal(name, 19, 4); break;
      case 'float': col = this.engine === 'oracle' ? tb.specificType(name, 'binary_float') : this.engine === 'sqlsrv' ? tb.specificType(name, 'real') : tb.float(name); break;
      case 'double': col = this.engine === 'oracle' ? tb.specificType(name, 'binary_double') : this.engine === 'sqlsrv' ? tb.specificType(name, 'float') : tb.double(name); break;
      case 'date': col = tb.date(name); break;
      case 'time': col = this.engine === 'oracle' ? tb.specificType(name, 'varchar2(16)') : tb.time(name); break;
      case 'datetime':
        col = this.engine === 'sqlsrv' ? tb.specificType(name, 'datetime2(0)') : this.engine === 'oracle' ? tb.specificType(name, 'timestamp(0)') : tb.datetime(name, { useTz: false });
        break;
      case 'timestamp': case 'timestamp_on_create': case 'timestamp_on_update':
        col = this.engine === 'sqlite' ? tb.specificType(name, 'timestamp')
          // En SQL Server "timestamp" es rowversion: se usa datetime2.
          : this.engine === 'sqlsrv' ? tb.specificType(name, 'datetime2(0)')
            : this.engine === 'oracle' ? tb.specificType(name, 'timestamp(0)') : tb.timestamp(name, { useTz: false });
        // MySQL y PostgreSQL: CURRENT_TIMESTAMP por defecto (y ON UPDATE en MySQL), como DreamFactory.
        if (type !== 'timestamp' && this.engine !== 'sqlite' && (f.default === undefined || f.default === null)) {
          f = { ...f, default: { expression: type === 'timestamp_on_update' && (this.engine === 'mysql' || this.engine === 'memsql') ? 'CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP' : 'CURRENT_TIMESTAMP' } };
        }
        break;
      case 'binary': col = this.engine === 'sqlsrv' ? tb.specificType(name, 'varbinary(max)') : tb.binary(name); break;
      case 'uuid': col = this.engine === 'oracle' ? tb.specificType(name, 'char(36)') : tb.uuid(name); break;
      case 'json':
        col = this.engine === 'sqlsrv' ? tb.specificType(name, 'nvarchar(max)') : this.engine === 'oracle' ? tb.specificType(name, 'clob') : tb.json(name);
        break;
      case 'jsonb':
        col = this.engine === 'pgsql' ? tb.jsonb(name) : this.engine === 'sqlsrv' ? tb.specificType(name, 'nvarchar(max)') : this.engine === 'oracle' ? tb.specificType(name, 'clob') : tb.json(name);
        break;
      default:
        if (f.db_type) { col = tb.specificType(name, String(f.db_type)); break; }
        throw new BadRequestException(`Invalid schema detected - no type or db_type element detected for field '${name}'.`);
    }
    if (type === 'id' || type === 'big_id' || type === 'pk') return;
    // DreamFactory: allow_null es false si no se indica.
    if (bool(f.allow_null, false)) col.nullable(); else col.notNullable();
    if (f.default && typeof f.default === 'object' && 'expression' in (f.default as Row)) {
      col.defaultTo(this.db.raw(String((f.default as Row).expression)) as never);
    } else if (f.default !== undefined && f.default !== null) {
      let d = f.default;
      if (type === 'boolean' && this.engine !== 'pgsql') d = bool(d) ? 1 : 0;
      else if (type === 'boolean') d = bool(d);
      col.defaultTo(d as never);
    }
    if (bool(f.is_primary_key)) col.primary();
    if (!alter) {
      if (bool(f.is_unique)) col.unique({ indexName: `undx_${table}_${name}` });
      else if (bool(f.is_index)) col.index();
    }
    if (f.description && this.engine !== 'sqlite') col.comment(String(f.description));
    if (alter) col.alter();
  }

  private foreignKey(tb: Knex.CreateTableBuilder | Knex.AlterTableBuilder, table: string, f: Row): void {
    const isRef = String(f.type ?? '').toLowerCase() === 'reference' || bool(f.is_foreign_key);
    if (!isRef || !f.ref_table) return;
    const fk = tb.foreign(String(f.name), `fk_${table}_${String(f.name)}`).references(String(f.ref_field ?? 'id')).inTable(String(f.ref_table));
    if (f.ref_on_delete) fk.onDelete(String(f.ref_on_delete));
    if (f.ref_on_update) fk.onUpdate(String(f.ref_on_update));
  }

  private fields(def: Row): Row[] {
    const f = def.field ?? def.fields;
    if (!Array.isArray(f)) return [];
    return (f as Row[]).filter((x) => x && typeof x === 'object' && x.name);
  }

  /** Crea una tabla nueva. */
  async createTable(def: Row): Promise<void> {
    const table = String(def.name);
    const fields = this.fields(def);
    if (!fields.length) throw new BadRequestException(`No valid fields exist in the received table schema.`);
    if (this.raw) {
      await this.rawCreate(table, def, fields);
      await this.saveExtras(table, def, fields);
      return;
    }
    await this.db.schema.createTable(table, (tb) => {
      for (const f of fields) this.column(tb, table, { ...f }, false);
      for (const f of fields) this.foreignKey(tb, table, f);
      if (def.description && this.engine !== 'sqlite') tb.comment(String(def.description));
    });
    await this.saveExtras(table, def, fields);
  }

  /** Agrega campos nuevos y modifica los que ya existen. */
  async updateTable(current: TableSchema, def: Row): Promise<void> {
    const table = current.name;
    const fields = this.fields(def);
    const existing = new Map(current.field.map((f) => [f.name.toLowerCase(), f]));
    const add = fields.filter((f) => !existing.has(String(f.name).toLowerCase()));
    const change = fields.filter((f) => existing.has(String(f.name).toLowerCase()) && PHYSICAL.some((k) => k in f));
    if (this.raw) {
      await this.rawUpdate(table, existing, add, change);
      await this.saveExtras(table, def, fields);
      return;
    }
    if (add.length) {
      await this.db.schema.alterTable(table, (tb) => {
        for (const f of add) this.column(tb, table, f, false);
        for (const f of add) this.foreignKey(tb, table, f);
      });
    }
    for (const f of change) {
      const cur = existing.get(String(f.name).toLowerCase())!;
      const merged: Row = {
        ...cur, type: cur.type === 'reference' ? 'integer' : cur.type, ...f,
        length: f.length ?? f.size ?? cur.length,
      };
      if (merged.type === 'id' || merged.type === 'big_id') continue;
      await this.db.schema.alterTable(table, (tb) => this.column(tb, table, merged, true));
      const wantUnique = 'is_unique' in f ? bool(f.is_unique) : cur.is_unique;
      if (wantUnique !== cur.is_unique) {
        await this.db.schema.alterTable(table, (tb) => {
          if (wantUnique) tb.unique([cur.name], { indexName: `undx_${table}_${cur.name}` });
          else tb.dropUnique([cur.name], `undx_${table}_${cur.name}`);
        });
      }
    }
    await this.saveExtras(table, def, fields);
  }

  async dropTable(table: string): Promise<void> {
    if (this.raw) await this.db.raw(`DROP TABLE ${this.raw.quote(table)}`);
    else await this.db.schema.dropTable(table);
    const sid = this.conn.serviceId;
    for (const t of ['db_table_extras', 'db_field_extras', 'db_relationship_extras']) {
      await this.sysDb(t).where({ service_id: sid, table }).delete().catch(() => undefined);
    }
  }

  async dropField(table: string, field: string): Promise<void> {
    if (this.raw) {
      await this.db.raw(`ALTER TABLE ${this.raw.quote(table)} DROP ${this.raw.dropColumnWord ?? ''}${this.raw.quote(field)}`);
      for (const sql of this.raw.afterAlter?.(table) ?? []) await this.db.raw(sql);
    }
    else await this.db.schema.alterTable(table, (tb) => tb.dropColumn(field));
    await this.sysDb('db_field_extras').where({ service_id: this.conn.serviceId, table, field }).delete().catch(() => undefined);
  }

  /** Etiquetas, descripciones y tipos DF que el motor no guarda (db_table_extras / db_field_extras). */
  private async saveExtras(table: string, def: Row, fields: Row[]): Promise<void> {
    const sid = this.conn.serviceId;
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const tableKeys = ['label', 'plural', 'description', 'alias', 'name_field'];
    const t: Row = {};
    for (const k of tableKeys) if (k in def) t[k] = def[k] === '' ? null : def[k];
    if (Object.keys(t).length) await this.upsert('db_table_extras', { service_id: sid, table }, t, now);
    for (const f of fields) {
      const e: Row = {};
      for (const k of ['label', 'description', 'alias']) if (k in f) e[k] = f[k] === '' ? null : f[k];
      for (const k of ['picklist', 'validation', 'db_function']) {
        if (k in f) e[k] = f[k] === null || f[k] === '' ? null : typeof f[k] === 'string' ? f[k] : JSON.stringify(f[k]);
      }
      const type = String(f.type ?? '').toLowerCase();
      // Motores sin tipo booleano (smallint): el tipo DF se guarda aparte, como hace DreamFactory.
      if (EXTRA_TYPES.has(type) || (type === 'boolean' && this.raw?.noBoolean)) e.extra_type = type;
      else if ('type' in f) e.extra_type = null;
      if (Object.keys(e).length) await this.upsert('db_field_extras', { service_id: sid, table, field: String(f.name) }, e, now);
    }
  }

  private async upsert(t: string, key: Row, data: Row, now: string): Promise<void> {
    const row = await this.sysDb(t).where(key).first();
    if (row) await this.sysDb(t).where(key).update({ ...data, last_modified_date: now });
    else if (Object.values(data).some((v) => v !== null)) await this.sysDb(t).insert({ ...key, ...data, created_date: now, last_modified_date: now });
  }
}
