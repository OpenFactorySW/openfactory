import { ApiOptions, BadRequestException, NotFoundException, ServiceCache, type Row } from '@openfactory/core';
import { Ddl } from '../ddl.ts';
import { splitList } from '../records.ts';
import type { TableSchema } from '../types.ts';
import { NO_RECORDS, SqlResource, dfEventTargets, unwrapRecords } from './table.ts';

function pick(row: Row, fields: string[]): Row {
  if (!fields.length || fields.includes('*')) return row;
  return Object.fromEntries(fields.filter((f) => f in row).map((f) => [f, row[f]]));
}

/**
 * _schema: definición de tablas (BaseDbSchemaResource de DreamFactory).
 * _schema, _schema/{tabla}, _schema/{tabla}/_field[/{campo}], _schema/{tabla}/_related[/{relación}].
 */
export class SchemaResource extends SqlResource {
  private get tableName(): string { return this.resourceParts[0] ?? ''; }
  private get sub(): string { return this.resourceParts[1] ?? ''; }
  private get subId(): string { return this.resourceParts.slice(2).join('/'); }

  protected eventTargets(): { name: string; resource: string }[] {
    return dfEventTargets(`${this.service.info.name}._schema`, this.resourceParts, '{table_name}', '{field}');
  }

  private checkSub(): void {
    if (this.sub && this.sub !== '_field' && this.sub !== '_related') {
      throw new BadRequestException(`Invalid resource '${this.sub}' for table '${this.tableName}'.`);
    }
  }

  private async describe(name: string, refresh = false): Promise<TableSchema> {
    const conn = await this.conn();
    const s = await conn.schema.describe(name, refresh);
    return { ...s, access: this.access(`_schema/${s.name}`) };
  }

  protected async handleGET(): Promise<unknown> {
    const conn = await this.conn();
    const refresh = this.request.paramBool('refresh');
    const fields = splitList(this.request.param(ApiOptions.FIELDS));
    if (!this.tableName) {
      const names = await this.visibleTables(conn, '_schema/', refresh);
      if (this.request.paramBool(ApiOptions.AS_LIST)) return { resource: names };
      const ids = splitList(this.request.param(ApiOptions.IDS));
      if (ids.length) {
        // Con ids DF describe cada tabla completa (describeTables), sin aplicar "fields".
        const out: Row[] = [];
        for (const n of ids) out.push((await this.describe(n)) as unknown as Row);
        return { resource: out };
      }
      const list = names;
      if (!fields.length || (fields.length === 1 && fields[0] === 'name')) return { resource: list.map((name) => ({ name })) };
      const out: Row[] = [];
      for (const n of list) out.push(pick((await this.describe(n)) as unknown as Row, fields));
      return { resource: out };
    }
    // DF no aplica "fields" al describir una tabla, sus campos o sus relaciones.
    this.checkSub();
    const s = await this.describe(this.tableName, refresh);
    if (this.sub === '_field') {
      if (!this.subId) return { resource: s.field };
      const f = s.field.find((x) => x.name === this.subId) ?? s.field.find((x) => x.name.toLowerCase() === this.subId.toLowerCase());
      if (!f) throw new NotFoundException(`Field '${this.subId}' not found.`);
      return f;
    }
    if (this.sub === '_related') {
      if (!this.subId) return { resource: s.related };
      const r = s.related.find((x) => x.name === this.subId || x.alias === this.subId);
      if (!r) throw new NotFoundException(`Relationship '${this.subId}' not found.`);
      return r;
    }
    return s;
  }

  /** Crea o actualiza una tabla según su definición. */
  private async upsertTable(def: Row, allowCreate: boolean, allowUpdate: boolean): Promise<string> {
    const conn = await this.conn();
    const name = String(def.name ?? '');
    if (!name) throw new BadRequestException('Table schema received does not have a valid name.');
    const ddl = new Ddl(conn, this.ctx.db);
    const existing = await conn.schema.resolveTable(name);
    try {
      if (existing) {
        if (!allowUpdate) throw new BadRequestException(`Table '${name}' already exists.`);
        await ddl.updateTable(await conn.schema.describe(existing.name), def);
      } else {
        if (!allowCreate) throw new NotFoundException(`Table "${name}" does not exist in the database.`);
        await ddl.createTable(def);
      }
    } finally {
      conn.schema.refresh();
    }
    return existing?.name ?? name;
  }

  /** Los cambios de esquema vacían la caché de lecturas del servicio (DbSchemaResource::flush). */
  protected async processRequest(): Promise<unknown> {
    const r = await super.processRequest();
    if (this.action !== 'GET') await new ServiceCache(this.ctx.platform, this.service.info.name).flush().catch(() => undefined);
    return r;
  }

  protected async handlePOST(): Promise<unknown> {
    if (!this.tableName) {
      const defs = unwrapRecords(this.request.payload);
      if (!defs.length) throw new BadRequestException(NO_RECORDS);
      const out: Row[] = [];
      // DreamFactory trata una tabla que ya existe como una actualización.
      for (const d of defs) out.push({ name: await this.upsertTable(d, true, true) });
      return { resource: out };
    }
    this.checkSub();
    const body = (this.request.payload ?? {}) as Row;
    if (this.sub === '_field') return this.saveFields(true);
    if (this.sub === '_related') throw new BadRequestException('Virtual relationships are not supported yet in OpenFactory.');
    return { name: await this.upsertTable({ ...body, name: this.tableName }, true, true) };
  }

  protected async handlePUT(): Promise<unknown> { return this.update(); }
  protected async handlePATCH(): Promise<unknown> { return this.update(); }

  private async update(): Promise<unknown> {
    if (!this.tableName) {
      const defs = unwrapRecords(this.request.payload);
      if (!defs.length) throw new BadRequestException(NO_RECORDS);
      const out: Row[] = [];
      for (const d of defs) out.push({ name: await this.upsertTable(d, false, true) });
      return { resource: out };
    }
    this.checkSub();
    if (this.sub === '_field') return this.saveFields(false);
    if (this.sub === '_related') throw new BadRequestException('Virtual relationships are not supported yet in OpenFactory.');
    const body = (this.request.payload ?? {}) as Row;
    return { name: await this.upsertTable({ ...body, name: this.tableName }, false, true) };
  }

  /** _field: agrega o modifica campos (uno por id o varios bajo resource). */
  private async saveFields(create: boolean): Promise<unknown> {
    const conn = await this.conn();
    const s = await conn.schema.describe(this.tableName);
    const body = (this.request.payload ?? {}) as Row;
    let fields: Row[];
    if (this.subId) fields = [{ ...body, name: body.name ?? this.subId }];
    else fields = unwrapRecords(body);
    if (!fields.length) throw new BadRequestException(NO_RECORDS);
    if (!create) {
      for (const f of fields) {
        if (!s.field.some((x) => x.name.toLowerCase() === String(f.name).toLowerCase())) throw new NotFoundException(`Field '${String(f.name)}' not found.`);
      }
    }
    try {
      await new Ddl(conn, this.ctx.db).updateTable(s, { field: fields });
    } finally {
      conn.schema.refresh();
    }
    if (this.subId) return { name: String(fields[0].name) };
    return { resource: fields.map((f) => ({ name: String(f.name) })) };
  }

  protected async handleDELETE(): Promise<unknown> {
    const conn = await this.conn();
    const ddl = new Ddl(conn, this.ctx.db);
    if (!this.tableName) {
      const ids = splitList(this.request.param(ApiOptions.IDS));
      const names = ids.length ? ids : unwrapRecords(this.request.payload).map((r) => String(r.name ?? ''));
      if (!names.length) throw new BadRequestException(NO_RECORDS);
      const out: Row[] = [];
      try {
        for (const n of names) {
          const t = await conn.schema.requireTable(n);
          await ddl.dropTable(t.name);
          out.push({ name: t.name });
        }
      } finally {
        conn.schema.refresh();
      }
      return { resource: out };
    }
    this.checkSub();
    const t = await conn.schema.requireTable(this.tableName);
    try {
      if (this.sub === '_field') {
        if (!this.subId) throw new BadRequestException('No field name given for delete request.');
        const s = await conn.schema.describe(t.name);
        const f = s.field.find((x) => x.name.toLowerCase() === this.subId.toLowerCase());
        if (!f) throw new NotFoundException(`Field '${this.subId}' not found.`);
        await ddl.dropField(t.name, f.name);
        return { success: true };
      }
      if (this.sub === '_related') throw new BadRequestException('Only virtual relationships can be deleted.');
      await ddl.dropTable(t.name);
      return { success: true };
    } finally {
      conn.schema.refresh();
    }
  }
}
