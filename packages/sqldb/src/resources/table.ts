import {
  ApiOptions, BadRequestException, BaseRestResource, ServiceCache, VerbsMask, toBool, type Knex, type Row,
} from '@openfactory/core';
import type { SqlConnection } from '../connection.ts';
import { TableAccess, printR, splitList } from '../records.ts';
import type { SqlDbService } from '../service.ts';

export const WRAPPER = 'resource';
export const NO_RECORDS = `No record(s) detected in request. Please make sure record(s) are wrapped in a '${WRAPPER}' tag. Example: {"${WRAPPER}":[{"record":1},{"record":2}]}`;

/** Registros bajo "resource" (o el cuerpo si ya es una lista). Un objeto suelto no cuenta. */
export function unwrapRecords(payload: unknown): Row[] {
  if (Array.isArray(payload)) return payload.filter((r) => r && typeof r === 'object') as Row[];
  if (!payload || typeof payload !== 'object') return [];
  const v = (payload as Row)[WRAPPER];
  if (Array.isArray(v)) return v.filter((r) => r && typeof r === 'object') as Row[];
  return v && typeof v === 'object' ? [v as Row] : [];
}

/**
 * Eventos de DreamFactory para recursos por tabla: primero el genérico ({table_name}) y luego
 * el del nombre real; con un segundo segmento se agrega su comodín ({id}, {field}).
 */
export function dfEventTargets(base: string, parts: string[], ident: string, second: string | null): { name: string; resource: string }[] {
  if (parts.length === 0 || (parts.length > 2) || (parts.length === 2 && !second)) return [{ name: base, resource: parts.join('/') }];
  if (parts.length === 1) return [{ name: `${base}.${ident}`, resource: parts[0] }, { name: `${base}.${parts[0]}`, resource: parts[0] }];
  return [{ name: `${base}.${ident}.${second}`, resource: parts.join('/') }, { name: `${base}.${parts[0]}.${second}`, resource: parts[1] }];
}

/** Base de los recursos del servicio SQL: acceso a la conexión del servicio. */
export abstract class SqlResource extends BaseRestResource {
  protected get sql(): SqlDbService { return this.service as unknown as SqlDbService; }
  protected conn(): Promise<SqlConnection> { return this.sql.connection(this.ctx); }

  /** Permisos del rol sobre un componente (31 para administradores). */
  protected access(component: string): number {
    if (this.ctx.session.isSysAdmin) return VerbsMask.GET | VerbsMask.POST | VerbsMask.PUT | VerbsMask.PATCH | VerbsMask.DELETE;
    return this.ctx.session.getServicePermissions(this.service.info.name, component);
  }

  /** Lista de tablas visible para el rol actual. */
  protected async visibleTables(conn: SqlConnection, prefix: string, refresh = false): Promise<string[]> {
    const names = await conn.schema.tableNames(refresh);
    if (this.ctx.session.isSysAdmin) return names;
    return names.filter((n) => this.access(`${prefix}${n}`) > 0);
  }
}

/**
 * _table: registros de las tablas (BaseDbTableResource / SqlTable de DreamFactory).
 * _table → lista de tablas; _table/{tabla} → registros; _table/{tabla}/{id} → un registro.
 */
export class TableResource extends SqlResource {
  protected verbAliases: Record<string, string> = {};

  private get tableName(): string { return this.resourceParts[0] ?? ''; }
  private get recordId(): string { return this.resourceParts.slice(1).join('/'); }

  protected eventTargets(): { name: string; resource: string }[] {
    return dfEventTargets(`${this.service.info.name}._table`, this.resourceParts, '{table_name}', '{id}');
  }

  private async access_(): Promise<TableAccess> {
    const conn = await this.conn();
    const schema = await conn.schema.describe(this.tableName);
    const t = new TableAccess(conn, schema, this.ctx.session);
    return t;
  }

  protected async handleGET(): Promise<unknown> {
    if (!this.tableName) {
      const conn = await this.conn();
      const names = await this.visibleTables(conn, '_table/', this.request.paramBool('refresh'));
      if (this.request.paramBool(ApiOptions.AS_LIST)) return { resource: names };
      const fields = splitList(this.request.param(ApiOptions.FIELDS));
      if (fields.some((f) => f !== 'name')) {
        const out: Row[] = [];
        for (const n of names) {
          const s = await conn.schema.describe(n);
          const row: Row = { name: n, label: s.label, plural: s.plural, is_view: s.is_view };
          out.push(fields.includes('*') ? row : Object.fromEntries(Object.entries(row).filter(([k]) => fields.includes(k))));
        }
        return { resource: out };
      }
      return { resource: names.map((name) => ({ name })) };
    }
    const t = await this.access_();
    // Caché de lecturas (cache_enabled / cache_ttl del servicio), con las claves de BaseDbTableResource.
    const cfg = (this.service.info.config ?? {}) as Row;
    const records0 = unwrapRecords(this.request.payload);
    const cacheable = toBool(cfg.cache_enabled) && !this.request.paramBool('count_only') && !(records0.length && !this.request.param(ApiOptions.IDS));
    let cacheKey = '';
    const cache = new ServiceCache(this.ctx.platform, this.service.info.name);
    if (cacheable) {
      const params = Object.entries(this.request.params)
        .map(([k, v]) => [k.toLowerCase(), v] as const)
        .filter(([k, v]) => k !== '_' && !(k === ApiOptions.FIELDS && v === '*') && v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
        .map(([k, v]) => `${k}=${v}`).join('&');
      cacheKey = t.table.name.toLowerCase() + (this.recordId ? `:${this.recordId}` : '') + (params ? `:${params}` : '');
      if (!this.request.paramBool('refresh')) {
        const hit = await cache.get<unknown>(cacheKey);
        if (hit !== undefined && hit !== null) return hit;
      }
    }
    const result = await this.readRecords(t);
    if (cacheKey) await cache.put(cacheKey, result, Number(cfg.cache_ttl ?? 0) || 0);
    return result;
  }

  private async readRecords(t: TableAccess): Promise<unknown> {
    if (this.recordId) return t.byId(this.recordId, this.request);
    if (this.request.paramBool('count_only')) return t.count(this.request);
    const ids = this.request.param(ApiOptions.IDS);
    const records = unwrapRecords(this.request.payload);
    let rows: Row[];
    const meta: Row = {};
    if (ids) rows = await t.byIds(splitList(ids), this.request);
    else if (records.length && !this.request.param(ApiOptions.FILTER)) {
      const idf = t.idFields(this.request);
      rows = await t.byIds(records.map((r) => idf.map((k) => r[k]).join(',')), this.request);
    } else {
      const r = await t.list(this.request);
      rows = r.rows;
      Object.assign(meta, r.meta);
    }
    const out: Row = { resource: rows };
    if (Object.keys(meta).length) out.meta = meta;
    if (this.request.paramBool(ApiOptions.INCLUDE_SCHEMA)) out.meta = { ...(out.meta as Row ?? {}), schema: t.table };
    return out;
  }

  protected async handlePOST(): Promise<unknown> {
    if (!this.tableName) return false;
    const t = await this.access_();
    if (this.recordId) throw new BadRequestException('Create record by identifier not currently supported.');
    const records = unwrapRecords(this.request.payload);
    if (!records.length) throw new BadRequestException(NO_RECORDS);
    await t.warm();
    const upsert = this.request.paramBool('upsert') && t.conn.allowUpsert;
    const rows = await t.batch(records, this.request, 'created', async (rec, _i, trx) => {
      if (upsert && t.pk.length === 1 && rec[t.pk[0]] != null && (await trx(t.table.name).where(t.pk[0], rec[t.pk[0]] as never).first())) {
        await t.updateOne(rec[t.pk[0]], rec, trx);
        return t.result(rec[t.pk[0]], this.request, trx);
      }
      const id = await t.createOne(rec, trx);
      return t.result(id, this.request, trx);
    });
    return { resource: rows };
  }

  protected async handlePUT(): Promise<unknown> { return this.update(); }
  protected async handlePATCH(): Promise<unknown> { return this.update(); }

  private async update(): Promise<unknown> {
    if (!this.tableName) return false;
    const t = await this.access_();
    await t.warm();
    const payload = this.request.payload;
    if (this.recordId) {
      const rec = payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Row) : {};
      const id = this.recordId;
      return t.conn.db.transaction(async (trx: Knex) => {
        await t.updateOne(id, rec, trx);
        return t.result(id, this.request, trx);
      });
    }
    const records = unwrapRecords(payload);
    const ids = this.request.param(ApiOptions.IDS);
    const filter = this.request.param(ApiOptions.FILTER);
    if (ids || filter) {
      // Con ids o filtro se aplica el primer registro recibido a todos.
      if (!records.length) throw new BadRequestException(NO_RECORDS);
      const rec = records[0];
      const list = ids ? splitList(ids) : await t.idsByFilter(this.request, filter!);
      const rows = await t.batch(list, this.request, 'updated', async (id, _i, trx) => {
        await t.updateOne(id, rec, trx);
        return t.result(id, this.request, trx);
      });
      return { resource: rows };
    }
    if (!records.length) throw new BadRequestException(NO_RECORDS);
    const idf = t.idFields(this.request);
    const rows = await t.batch(records, this.request, 'updated', async (rec, i, trx) => {
      if (idf.some((k) => rec[k] === undefined || rec[k] === null || rec[k] === '')) {
        throw new BadRequestException(`Required id field(s) not found in record ${i}: ${printR(rec)}`);
      }
      const id = idf.map((k) => rec[k]).join(',');
      await t.updateOne(id, rec, trx);
      return t.result(id, this.request, trx);
    });
    return { resource: rows };
  }

  protected async handleDELETE(): Promise<unknown> {
    if (!this.tableName) return false;
    const t = await this.access_();
    await t.warm();
    const del = async (id: unknown, trx: Knex): Promise<Row> => {
      const before = await t.rawById(id, this.request, trx);
      await t.deleteOne(id, trx);
      return t.result(id, this.request, trx, before ?? undefined);
    };
    if (this.recordId) {
      const id = this.recordId;
      return t.conn.db.transaction((trx: Knex) => del(id, trx));
    }
    const ids = this.request.param(ApiOptions.IDS);
    const filter = this.request.param(ApiOptions.FILTER);
    const records = unwrapRecords(this.request.payload);
    let list: unknown[];
    if (ids) list = splitList(ids);
    else if (filter) list = await t.idsByFilter(this.request, filter);
    else if (records.length) {
      const idf = t.idFields(this.request);
      list = records.map((r, i) => {
        if (idf.some((k) => r[k] === undefined || r[k] === null)) throw new BadRequestException(`Required id field(s) not found in record ${i}: ${printR(r)}`);
        return idf.map((k) => r[k]).join(',');
      });
    } else if (this.request.paramBool(ApiOptions.FORCE)) list = await t.idsByFilter(this.request, null);
    else throw new BadRequestException('No filter or records given for delete request.');
    const rows = await t.batch(list, this.request, 'deleted', (id, _i, trx) => del(id, trx));
    return { resource: rows };
  }
}
