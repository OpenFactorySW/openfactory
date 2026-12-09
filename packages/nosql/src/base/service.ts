import {
  ApiOptions, BadRequestException, BaseRestResource, BaseRestService, NotFoundException, ServiceCache, ServiceTypeGroups, VerbsMask, nowString, toBool,
  type ConfigHandler, type HandlerContext, type ResourceEntry, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { catalogEntry, configTableHandler, readConfigTable, type ConfigTableSpec } from '@openfactory/system';
import { fieldLabel, isPlainObject, labelize, pluralize, splitComma, unwrapResources } from './util.ts';

/**
 * Base de los servicios NoSQL (BaseDbService + BaseNoSqlDbTableResource de df-database, Apache-2.0):
 * recursos _schema y _table, configuración con caché, allow_upsert y max_records.
 */

export interface NoSqlField {
  name: string;
  db_type?: string;
  type?: string | null;
  is_primary_key?: boolean;
  auto_increment?: boolean;
  required?: boolean;
  allow_null?: boolean;
}

/** Datos de la tabla que necesita cada motor para describirla. */
export interface NoSqlTableInfo { name: string; fields: NoSqlField[] }

export abstract class NoSqlService extends BaseRestService {
  /** Clase del recurso _table de este motor. */
  protected abstract tableResource(): new (svc: BaseRestService) => BaseRestResource;

  /** Nombres reales de las tablas (colecciones, bases, tablas...). */
  abstract tableNames(ctx: HandlerContext): Promise<string[]>;
  /** Campos que el motor conoce de una tabla (normalmente solo la clave). */
  abstract tableFields(ctx: HandlerContext, table: string): Promise<NoSqlField[]>;
  abstract createTable(ctx: HandlerContext, name: string, def: Row): Promise<void>;
  abstract dropTable(ctx: HandlerContext, name: string): Promise<void>;
  /** Cambios de una tabla existente (la mayoría de los motores no hace nada). */
  async updateTable(_ctx: HandlerContext, _name: string, _def: Row): Promise<void> { /* nada */ }
  /** Datos nativos de la tabla que DreamFactory devuelve en "native" al describirla. */
  async tableNative(_ctx: HandlerContext, _name: string): Promise<unknown> { return []; }

  /** Configuración leída de la base de sistema, sin enmascarar y con lookups reemplazados. */
  async config(ctx: HandlerContext): Promise<Row> {
    const spec = (this.constructor as typeof NoSqlService & { spec?: ConfigTableSpec }).spec;
    const out: Row = spec ? await readConfigTable(spec, this.info.id, ctx, false) : {};
    for (const [k, v] of Object.entries(out)) if (typeof v === 'string') out[k] = ctx.session.replaceLookups(v, true);
    const local = this.localConfig();
    out.allow_upsert = toBool(local.allow_upsert);
    out.max_records = local.max_records;
    return out;
  }

  localConfig(): Row {
    const c = this.info.config;
    if (typeof c === 'string') { try { return JSON.parse(c) as Row; } catch { return {}; } }
    return isPlainObject(c) ? c : {};
  }

  get upsertAllowed(): boolean { return toBool(this.localConfig().allow_upsert); }

  /** getMaxRecordsLimit. */
  maxRecords(def = 1000): number {
    const n = Number.parseInt(String(this.localConfig().max_records ?? ''), 10);
    return Number.isNaN(n) || n < 1 ? def : n;
  }

  get cacheEnabled(): boolean { return toBool(this.localConfig().cache_enabled); }

  resources(): ResourceEntry[] {
    return [
      { name: '_schema', label: 'Schema', description: 'Database schema', factory: NoSqlSchemaResource as never },
      { name: '_table', label: 'Tables', description: 'Database tables', factory: this.tableResource() as never },
    ];
  }

  protected async handleGET(): Promise<unknown> {
    if (this.request.paramBool('as_access_list')) return { resource: await this.accessList(this.ctx) };
    const list = this.resources().map((r) => ({ name: r.name }));
    if (this.request.paramBool(ApiOptions.AS_LIST)) return { resource: list.map((r) => r.name) };
    return { resource: list };
  }

  async accessList(ctx: HandlerContext): Promise<string[]> {
    const list = await super.accessList(ctx);
    let tables: string[] = [];
    try { tables = await this.tableNames(ctx); } catch { return list; }
    const out: string[] = [];
    for (const item of list) {
      out.push(item);
      const m = /^(_schema|_table)\/\*$/.exec(item);
      if (!m) continue;
      for (const t of tables) {
        out.push(`${m[1]}/${t}/`, `${m[1]}/${t}/*`);
      }
    }
    return out;
  }

  /** Nombre real de una tabla (sin distinguir mayúsculas), o null. */
  async findTable(ctx: HandlerContext, name: string, refresh = false): Promise<string | null> {
    const names = await this.cachedTableNames(ctx, refresh);
    return names.find((n) => n === name) ?? names.find((n) => n.toLowerCase() === name.toLowerCase()) ?? null;
  }

  /** Lista de tablas guardada en la caché del servicio sin vencimiento (clave table_names, como DreamFactory). */
  async cachedTableNames(ctx: HandlerContext, refresh = false): Promise<string[]> {
    const cache = this.serviceCache(ctx);
    let names = refresh ? undefined : await cache.get<string[]>('table_names');
    if (!names) { names = await this.tableNames(ctx); await cache.forever('table_names', names); }
    return names;
  }
  async invalidateNames(ctx: HandlerContext): Promise<void> { await this.serviceCache(ctx).forget('table_names'); }

  /** TableSchema::toArray con los extras guardados (etiqueta, plural, descripción, alias). */
  async describeTable(ctx: HandlerContext, name: string): Promise<Row> {
    const fields = await this.tableFields(ctx, name);
    const ex = (await ctx.db('db_table_extras').where({ service_id: this.info.id, table: name }).first().catch(() => undefined)) as Row | undefined;
    const fex = (await ctx.db('db_field_extras').where({ service_id: this.info.id, table: name }).catch(() => [])) as Row[];
    const label = (ex?.label as string) || fieldLabel(name);
    const access = ctx.session.isSysAdmin ? 31 : ctx.session.getServicePermissions(this.info.name, `_schema/${name}`);
    const extraNames = fex.map((f) => String(f.field)).filter((n) => !fields.some((f) => f.name === n));
    const all: NoSqlField[] = [...fields, ...extraNames.map((n) => ({ name: n }))];
    return {
      alias: ex?.alias ?? null,
      name,
      label,
      description: ex?.description ?? null,
      native: await this.tableNative(ctx, name),
      plural: (ex?.plural as string) || pluralize(label),
      is_view: false,
      primary_key: fields.filter((f) => f.is_primary_key).map((f) => f.name),
      name_field: ex?.name_field ?? null,
      field: all.map((f) => fieldRow(f, fex.find((x) => x.field === f.name))),
      related: [],
      constraints: [],
      access,
    };
  }

  /** Guarda etiqueta, plural, descripción y alias de la tabla. */
  async saveTableExtras(ctx: HandlerContext, name: string, def: Row): Promise<void> {
    const data: Row = {};
    for (const k of ['label', 'plural', 'description', 'alias', 'name_field']) if (k in def) data[k] = def[k] === '' ? null : def[k];
    if (!Object.keys(data).length) return;
    const now = nowString();
    const where = { service_id: this.info.id, table: name };
    const has = await ctx.db('db_table_extras').where(where).first();
    if (has) await ctx.db('db_table_extras').where(where).update({ ...data, last_modified_date: now });
    else await ctx.db('db_table_extras').insert({ ...where, ...data, created_date: now, last_modified_date: now });
  }

  async dropTableExtras(ctx: HandlerContext, name: string): Promise<void> {
    for (const t of ['db_table_extras', 'db_field_extras', 'db_relationship_extras']) {
      await ctx.db(t).where({ service_id: this.info.id, table: name }).delete().catch(() => undefined);
    }
  }

  /** Caché de lecturas del servicio. */
  serviceCache(ctx: HandlerContext): ServiceCache { return new ServiceCache(ctx.platform, this.info.name); }
  cacheTtl(): number { return Number(this.localConfig().cache_ttl ?? 0) || 0; }
}

function fieldRow(f: NoSqlField, ex?: Row): Row {
  return {
    alias: ex?.alias ?? null,
    name: f.name,
    label: (ex?.label as string) || fieldLabel(f.name),
    description: ex?.description ?? null,
    native: [],
    type: (ex?.extra_type as string) ?? f.type ?? null,
    db_type: f.db_type ?? null,
    length: null, precision: null, scale: null, default: null,
    required: f.required ?? false,
    allow_null: f.allow_null ?? true,
    fixed_length: false, supports_multibyte: false,
    auto_increment: f.auto_increment ?? false,
    is_primary_key: f.is_primary_key ?? false,
    is_unique: false, is_index: false, is_foreign_key: false,
    ref_table: null, ref_field: null, ref_on_update: null, ref_on_delete: null,
    picklist: ex?.picklist ?? null, validation: ex?.validation ?? null, db_function: ex?.db_function ?? null,
    is_virtual: toBool(ex?.is_virtual), is_aggregate: toBool(ex?.is_aggregate),
  };
}

/** _schema de un servicio NoSQL (DbSchemaResource con el esquema mínimo del motor). */
export class NoSqlSchemaResource extends BaseRestResource {
  protected get svc(): NoSqlService { return this.service as unknown as NoSqlService; }
  private get tableName(): string { return this.resourceParts[0] ?? ''; }
  private get sub(): string { return this.resourceParts[1] ?? ''; }
  private get subId(): string { return this.resourceParts.slice(2).join('/'); }

  protected eventTargets(): { name: string; resource: string }[] {
    const base = `${this.service.info.name}._schema`;
    const p = this.resourceParts;
    if (p.length === 0 || p.length > 2) return [{ name: base, resource: p.join('/') }];
    if (p.length === 1) return [{ name: `${base}.{table_name}`, resource: p[0] }, { name: `${base}.${p[0]}`, resource: p[0] }];
    return [{ name: `${base}.{table_name}.{field}`, resource: p.join('/') }, { name: `${base}.${p[0]}.{field}`, resource: p[1] }];
  }

  private async requireTable(name: string, refresh = true): Promise<string> {
    const real = await this.svc.findTable(this.ctx, name, refresh);
    if (!real) throw new NotFoundException(`Table "${name}" does not exist in the database.`);
    return real;
  }

  private access(component: string): number {
    if (this.ctx.session.isSysAdmin) return VerbsMask.GET | VerbsMask.POST | VerbsMask.PUT | VerbsMask.PATCH | VerbsMask.DELETE;
    return this.ctx.session.getServicePermissions(this.service.info.name, component);
  }

  protected async handleGET(): Promise<unknown> {
    const refresh = this.request.paramBool('refresh');
    if (!this.tableName) {
      let names = await this.svc.cachedTableNames(this.ctx, true);
      if (!this.ctx.session.isSysAdmin) names = names.filter((n) => this.access(`_schema/${n}`) > 0);
      if (this.request.paramBool(ApiOptions.AS_LIST)) return { resource: names };
      const ids = splitComma(this.request.param(ApiOptions.IDS));
      if (ids.length) {
        const out: Row[] = [];
        for (const n of ids) out.push(await this.svc.describeTable(this.ctx, await this.requireTable(n)));
        return { resource: out };
      }
      const fields = splitComma(this.request.param(ApiOptions.FIELDS));
      if (!fields.length || (fields.length === 1 && fields[0] === 'name')) return { resource: names.map((name) => ({ name })) };
      const out: Row[] = [];
      for (const n of names) {
        const d = await this.svc.describeTable(this.ctx, n);
        out.push(fields.includes('*') ? d : Object.fromEntries(fields.filter((f) => f in d).map((f) => [f, d[f]])));
      }
      return { resource: out };
    }
    void refresh;
    const real = await this.requireTable(this.tableName);
    if (this.sub && this.sub !== '_field' && this.sub !== '_related') {
      throw new BadRequestException(`Invalid resource '${this.sub}' for table '${this.tableName}'.`);
    }
    const d = await this.svc.describeTable(this.ctx, real);
    if (this.sub === '_field') {
      const fields = d.field as Row[];
      if (!this.subId) return { resource: fields };
      const f = fields.find((x) => x.name === this.subId);
      if (!f) throw new NotFoundException(`Field '${this.subId}' not found.`);
      return f;
    }
    if (this.sub === '_related') {
      if (!this.subId) return { resource: [] };
      throw new NotFoundException(`Relationship '${this.subId}' not found.`);
    }
    return d;
  }

  private tableDefs(): Row[] {
    const payload = this.request.payload;
    if (this.tableName) {
      const def = isPlainObject(payload) ? { ...payload } : {};
      if (!def.name) def.name = this.tableName;
      return [def];
    }
    const list = unwrapResources(payload).filter(isPlainObject) as Row[];
    if (!list.length) throw new BadRequestException('No data in schema create request.');
    return list;
  }

  protected async handlePOST(): Promise<unknown> {
    if (this.sub) return this.fieldRequest();
    const out: Row[] = [];
    for (const def of this.tableDefs()) {
      const name = String(def.name ?? '');
      if (!name) throw new BadRequestException('Table schema received does not have a valid name.');
      const real = await this.svc.findTable(this.ctx, name, true);
      if (!real) await this.svc.createTable(this.ctx, name, def);
      else await this.svc.updateTable(this.ctx, real, def);
      await this.svc.invalidateNames(this.ctx);
      await this.svc.saveTableExtras(this.ctx, real ?? name, def);
      out.push({ name: real ?? name });
    }
    return this.tableName ? out[0] : { resource: out };
  }

  protected async handlePUT(): Promise<unknown> { return this.update(); }
  protected async handlePATCH(): Promise<unknown> { return this.update(); }

  private async update(): Promise<unknown> {
    if (this.sub) return this.fieldRequest();
    const out: Row[] = [];
    for (const def of this.tableDefs()) {
      const name = String(def.name ?? '');
      if (!name) throw new BadRequestException('Table schema received does not have a valid name.');
      const real = await this.requireTable(name);
      await this.svc.updateTable(this.ctx, real, def);
      await this.svc.saveTableExtras(this.ctx, real, def);
      out.push({ name: real });
    }
    return this.tableName ? out[0] : { resource: out };
  }

  /** Campos y relaciones: los motores NoSQL no tienen columnas; se guardan solo los extras. */
  private async fieldRequest(): Promise<unknown> {
    const real = await this.requireTable(this.tableName);
    if (this.sub !== '_field') throw new BadRequestException(`Invalid resource '${this.sub}' for table '${this.tableName}'.`);
    const payload = this.request.payload;
    const defs = this.subId ? [{ ...(isPlainObject(payload) ? payload : {}), name: this.subId }] : (unwrapResources(payload).filter(isPlainObject) as Row[]);
    const now = nowString();
    for (const f of defs) {
      const where = { service_id: this.svc.info.id, table: real, field: String(f.name) };
      const data: Row = {};
      for (const k of ['label', 'description', 'alias', 'picklist', 'validation', 'db_function']) if (k in f) data[k] = typeof f[k] === 'object' && f[k] !== null ? JSON.stringify(f[k]) : f[k];
      if ('type' in f) data.extra_type = f.type;
      const has = await this.ctx.db('db_field_extras').where(where).first();
      if (has) await this.ctx.db('db_field_extras').where(where).update({ ...data, last_modified_date: now });
      else await this.ctx.db('db_field_extras').insert({ ...where, ...data, created_date: now, last_modified_date: now });
    }
    return { resource: defs.map((f) => ({ name: f.name })) };
  }

  protected async handleDELETE(): Promise<unknown> {
    if (!this.tableName) throw new BadRequestException('Invalid format for DELETE Table request.');
    const real = await this.requireTable(this.tableName, this.request.paramBool('refresh'));
    if (this.sub === '_field' && this.subId) {
      await this.ctx.db('db_field_extras').where({ service_id: this.svc.info.id, table: real, field: this.subId }).delete();
      return { success: true };
    }
    await this.svc.dropTable(this.ctx, real);
    await this.svc.invalidateNames(this.ctx);
    await this.svc.dropTableExtras(this.ctx, real);
    return { success: true };
  }
}

/** Configuración de un servicio NoSQL: su tabla *_config más caché, allow_upsert y max_records. */
export function noSqlConfigHandler(type: string, spec: ConfigTableSpec, validate?: (merged: Row) => void): ConfigHandler {
  const base = configTableHandler(type, spec);
  return {
    async load(serviceId, ctx) {
      const out = await base.load(serviceId, ctx);
      const svc = (await ctx.db('service').select('config').where('id', serviceId).first()) as Row | undefined;
      let local: Row = {};
      try { local = typeof svc?.config === 'string' ? (JSON.parse(svc.config) as Row) : {}; } catch { local = {}; }
      if (!isPlainObject(local)) local = {};
      const cache = await ctx.db('service_cache_config').where('service_id', serviceId).first();
      out.cache_enabled = cache ? toBool(cache.cache_enabled) : false;
      out.cache_ttl = cache ? Number(cache.cache_ttl) : 0;
      out.allow_upsert = toBool(local.allow_upsert);
      const max = Number.parseInt(String(local.max_records ?? ''), 10);
      out.max_records = Number.isNaN(max) ? false : max;
      return out;
    },
    async save(serviceId, config, ctx) {
      if (validate) {
        const cur = spec.table ? (((await ctx.db(spec.table).where('service_id', serviceId).first()) as Row | undefined) ?? {}) : {};
        validate({ ...cur, ...config });
      }
      await base.save(serviceId, config, ctx);
      if ('cache_enabled' in config || 'cache_ttl' in config) {
        const cache = { cache_enabled: toBool(config.cache_enabled) ? 1 : 0, cache_ttl: Number(config.cache_ttl ?? 0) || 0 };
        const has = await ctx.db('service_cache_config').where('service_id', serviceId).first();
        if (has) await ctx.db('service_cache_config').where('service_id', serviceId).update(cache);
        else await ctx.db('service_cache_config').insert({ service_id: serviceId, ...cache });
      }
      const svc = (await ctx.db('service').select('config').where('id', serviceId).first()) as Row | undefined;
      let local: Row = {};
      try { local = typeof svc?.config === 'string' ? (JSON.parse(svc.config) as Row) : {}; } catch { local = {}; }
      if (!isPlainObject(local)) local = {};
      if ('allow_upsert' in config) local.allow_upsert = toBool(config.allow_upsert);
      if ('max_records' in config) {
        const n = Number.parseInt(String(config.max_records ?? ''), 10);
        if (!Number.isNaN(n) && n > 0) local.max_records = n; else delete local.max_records;
      }
      await ctx.db('service').where('id', serviceId).update({ config: JSON.stringify(Object.keys(local).length ? local : []) });
    },
    async remove(serviceId, ctx) {
      if (spec.table) await ctx.db(spec.table).where('service_id', serviceId).delete();
      await ctx.db('service_cache_config').where('service_id', serviceId).delete();
    },
    async schema() { return (catalogEntry(type)?.config_schema ?? []) as unknown[]; },
  };
}

export function noSqlServiceType(
  name: string, spec: ConfigTableSpec, factory: (info: ServiceInfo) => NoSqlService, validate?: (merged: Row) => void,
): ServiceTypeDef {
  const e = catalogEntry(name);
  return {
    name, label: e?.label ?? name, description: e?.description ?? '', group: e?.group ?? ServiceTypeGroups.DATABASE,
    singleton: false, dependenciesRequired: e?.dependencies_required ?? null, subscriptionRequired: e?.subscription_required ?? null,
    serviceDefinitionEditable: e?.service_definition_editable ?? false,
    config: noSqlConfigHandler(name, spec, validate),
    factory,
  };
}
