import {
  ApiOptions, BadRequestException, InternalServerErrorException, PlainException, RestException,
  type HandlerContext, type Row, type ServiceInfo,
} from '@openfactory/core';
import type { ConfigTableSpec } from '@openfactory/system';
import { NoSqlService, noSqlServiceType, type NoSqlField } from '../base/service.ts';
import { NoSqlTableResource, optBool, type Extras, type IdInfo } from '../base/table.ts';
import { isPlainObject, requireMoreFields, splitComma, type RecordSet } from '../base/util.ts';

/**
 * Servicio couchdb (df-couchdb, Apache-2.0) escrito sobre la API HTTP de CouchDB.
 * Cada base de CouchDB es una tabla; _id y _rev son los campos conocidos.
 * Los mensajes de error siguen el formato de php-on-couch: "<estado> (<método> <ruta> <parámetros>)".
 *
 * Diferencias a propósito con DreamFactory 2.14:
 * - Las operaciones en lote usan _bulk_docs sin all_or_nothing (CouchDB 2+ lo rechaza con 417).
 * - PUT por id o por ids reemplaza el documento indicado (DreamFactory pierde el id y crea otro documento).
 */

export const COUCH_SPEC: ConfigTableSpec = {
  table: 'couchdb_config',
  fields: ['dsn', 'options'],
  casts: { options: 'array' },
};

const ID = '_id';
const REV = '_rev';
const NO_FILTERS = 'SQL-like filters are not currently available for CouchDB.\n';

function validateCouch(cfg: Row): void {
  const opts = isPlainObject(cfg.options) ? cfg.options : {};
  if ((cfg.dsn === null || cfg.dsn === undefined) && (opts.db === null || opts.db === undefined)) {
    throw new BadRequestException("Database name must be included in the 'dsn' or as an 'option' attribute.");
  }
}

/** urlencode de PHP. */
function urlencode(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*~]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%20/g, '+');
}

/** json_encode de PHP para los parámetros del mensaje de error ([] si no hay). */
function phpJson(v: Row): string {
  return Object.keys(v).length ? JSON.stringify(v).replace(/\//g, '\\/') : '[]';
}

/** Error de CouchDB con el código HTTP (couchException). */
export class CouchError extends Error {
  constructor(message: string, readonly code: number) { super(message); }
}

/** Parámetros de consulta que php-on-couch acepta (query_defs) y su conversión. */
const QUERY_DEFS: Record<string, 'int' | 'json' | 'bool' | 'string' | 'static' | 'raw' | 'array'> = {
  since: 'int', heartbeat: 'int', style: 'raw', conflicts: 'static', revs: 'static', revs_info: 'static', rev: 'raw',
  key: 'json', keys: 'array', startkey: 'json', endkey: 'json', startkey_docid: 'string', endkey_docid: 'string',
  limit: 'int', stale: 'static', descending: 'bool', skip: 'int', group: 'bool', group_level: 'int', reduce: 'bool',
  include_docs: 'bool', inclusive_end: 'bool', attachments: 'bool',
};
const STATIC_VALUES: Record<string, string> = { conflicts: 'true', revs: 'true', revs_info: 'true', stale: 'ok' };

function phpBool(v: unknown): boolean {
  if (typeof v === 'string') return v !== '' && v !== '0';
  return !!v;
}

/** setQueryParameters: solo las opciones que CouchDB entiende, convertidas como en php-on-couch. */
export function couchQuery(extras: Row): { query: Row; keys?: unknown[] } {
  const query: Row = {};
  let keys: unknown[] | undefined;
  for (const [k, v] of Object.entries(extras)) {
    const t = QUERY_DEFS[k];
    if (!t) continue;
    switch (t) {
      case 'int': query[k] = Number.parseInt(String(v ?? 0), 10) || 0; break;
      case 'static': query[k] = STATIC_VALUES[k]; break;
      case 'json': query[k] = JSON.stringify(v); break;
      case 'array': if (Array.isArray(v)) keys = v; break;
      case 'string': query[k] = String(v ?? ''); break;
      case 'bool': query[k] = JSON.stringify(phpBool(v)); break;
      default: query[k] = v;
    }
  }
  return { query, keys };
}

/** Cliente HTTP mínimo de CouchDB (couchClient de php-on-couch). */
export class CouchClient {
  private base: string;
  private auth: string | null = null;
  constructor(dsn: string) {
    const u = new URL(dsn || 'http://localhost:5984');
    if (u.username || u.password) {
      this.auth = 'Basic ' + Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64');
      u.username = ''; u.password = '';
    }
    this.base = u.toString().replace(/\/+$/, '');
  }

  /**
   * Petición a CouchDB. withReason: php-on-couch solo agrega el motivo (" - missing") cuando la respuesta
   * se decodifica como objeto, es decir, en las llamadas que no usan asArray().
   */
  async request(method: string, path: string, opts: { query?: Row; body?: unknown; ok?: number[]; withReason?: boolean } = {}): Promise<Row> {
    const query = opts.query ?? {};
    const qs = Object.entries(query).map(([k, v]) => `${urlencode(k)}=${urlencode(String(v))}`).join('&');
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.auth) headers.Authorization = this.auth;
    let body: string | undefined;
    if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }
    let res: Response;
    try {
      res = await fetch(this.base + path + (qs ? `?${qs}` : ''), { method, headers, body, signal: AbortSignal.timeout(Number(process.env.COUCHDB_TIMEOUT_MS ?? 30000)) });
    } catch (e) {
      throw new CouchError(`No response from server - (${method} ${path} ${phpJson(query)})`, 0);
    }
    const text = await res.text();
    let parsed: unknown = text;
    try { parsed = JSON.parse(text); } catch { /* texto */ }
    if ((opts.ok ?? [200]).includes(res.status)) return parsed as Row;
    let message = res.statusText;
    if (opts.withReason && isPlainObject(parsed) && parsed.reason !== undefined) message += ` - ${String(parsed.reason)}`;
    throw new CouchError(`${message} (${method} ${path} ${phpJson(query)})`, res.status);
  }

  listDatabases(): Promise<string[]> { return this.request('GET', '/_all_dbs', { withReason: true }) as unknown as Promise<string[]>; }
  databaseInfo(db: string): Promise<Row> { return this.request('GET', `/${urlencode(db)}`); }
  createDatabase(db: string): Promise<Row> { return this.request('PUT', `/${urlencode(db)}`, { ok: [201, 202] }); }
  deleteDatabase(db: string): Promise<Row> { return this.request('DELETE', `/${urlencode(db)}`, { ok: [200, 202] }); }

  getDoc(db: string, id: string): Promise<Row> {
    const path = id.startsWith('_design')
      ? `/${urlencode(db)}/_design/${urlencode(id.replace('_design/', ''))}`
      : `/${urlencode(db)}/${urlencode(id)}`;
    return this.request('GET', path);
  }

  storeDoc(db: string, doc: Row): Promise<Row> {
    for (const k of Object.keys(doc)) {
      if (['_conflicts', '_revisions', '_revs_info'].includes(k)) delete doc[k];
      else if (k.startsWith('_') && !['_id', '_rev', '_attachments', '_deleted'].includes(k)) {
        throw new BadRequestException(`Property ${k} can't begin with an underscore`);
      }
    }
    const id = doc[ID];
    if (id !== undefined && id !== null && id !== '' && id !== 0 && id !== '0') {
      return this.request('PUT', `/${urlencode(db)}/${urlencode(String(id))}`, { body: doc, ok: [200, 201] });
    }
    return this.request('POST', `/${urlencode(db)}`, { body: doc, ok: [200, 201] });
  }

  storeDocs(db: string, docs: Row[]): Promise<Row[]> {
    return this.request('POST', `/${urlencode(db)}/_bulk_docs`, { body: { docs }, ok: [200, 201, 202] }) as unknown as Promise<Row[]>;
  }

  deleteDoc(db: string, doc: Row): Promise<Row> {
    if (!doc[ID] || !doc[REV]) throw new InternalServerErrorException('Document should contain _id and _rev');
    return this.request('DELETE', `/${urlencode(db)}/${urlencode(String(doc[ID]))}?rev=${urlencode(String(doc[REV]))}`, { ok: [200, 202] });
  }

  async allDocs(db: string, query: Row, keys?: unknown[]): Promise<Row> {
    const path = `/${urlencode(db)}/_all_docs`;
    if (keys) return this.request('POST', path, { query, body: { keys } });
    return this.request('GET', path, { query });
  }

  async view(db: string, design: string, view: string, query: Row, keys?: unknown[]): Promise<Row> {
    const path = `/${urlencode(db)}/_design/${urlencode(design)}/_view/${urlencode(view)}`;
    if (keys) return this.request('POST', path, { query, body: { keys } });
    return this.request('GET', path, { query });
  }
}

/** Errores del cliente fuera de un registro: formato crudo {code, message} como los de DreamFactory. */
function rawError(e: unknown): unknown {
  if (e instanceof CouchError) return new PlainException(e.message, e.code, 500);
  return e;
}

export class CouchDbService extends NoSqlService {
  static spec = COUCH_SPEC;
  protected tableResource() { return CouchTable as never; }

  async client(ctx: HandlerContext): Promise<CouchClient> {
    const cfg = await this.config(ctx);
    return new CouchClient(String(cfg.dsn ?? '') || 'http://localhost:5984');
  }

  async tableNames(ctx: HandlerContext): Promise<string[]> {
    try {
      return [...(await (await this.client(ctx)).listDatabases())].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    } catch (e) { throw rawError(e); }
  }

  async tableFields(): Promise<NoSqlField[]> {
    return [
      { name: ID, db_type: 'string', type: null, is_primary_key: true, auto_increment: true, allow_null: true },
      { name: REV, db_type: 'string', type: null, is_primary_key: false, auto_increment: false, allow_null: true },
    ];
  }

  async tableNative(ctx: HandlerContext, name: string): Promise<unknown> {
    try { return await (await this.client(ctx)).databaseInfo(name); } catch (e) { throw rawError(e); }
  }

  async createTable(ctx: HandlerContext, name: string): Promise<void> {
    try { await (await this.client(ctx)).createDatabase(name); } catch (e) { throw rawError(e); }
  }

  async dropTable(ctx: HandlerContext, name: string): Promise<void> {
    try { await (await this.client(ctx)).deleteDatabase(name); } catch (e) { throw rawError(e); }
  }
}

/** cleanRecord de df-couchdb: _id y _rev siempre (desde id/rev/value.rev si hace falta) más los campos pedidos. */
function cleanCouch(record: Row, include: unknown): Row {
  if (include === '*') return record;
  const value = isPlainObject(record.value) ? record.value : {};
  const id = record[ID] !== undefined ? record[ID] : (record.id ?? null);
  const rev = record[REV] !== undefined ? record[REV] : (record.rev !== undefined ? record.rev : (value.rev ?? null));
  const out: Row = { [ID]: id, [REV]: rev };
  if (include === undefined || include === null || include === '' || (Array.isArray(include) && !include.length)) return out;
  const list = Array.isArray(include) ? include.map(String) : splitComma(String(include).replace(/^,+|,+$/g, ''));
  for (const key of list) {
    if (key.toLowerCase() === ID || key.toLowerCase() === REV) continue;
    out[key] = record[key] ?? null;
  }
  return out;
}

function cleanCouchRows(rows: Row[], include: unknown, useDoc: boolean): Row[] {
  return rows.map((r0) => {
    const r = useDoc && r0.doc !== undefined && r0.doc !== null ? (r0.doc as Row) : r0;
    return include === '*' ? r : cleanCouch(r, include);
  });
}

/** array_merge de PHP para registros asociativos. */
function merge(a: Row, b: Row): Row { return { ...a, ...b }; }

/** recordArrayMerge: une cada registro con el resultado del lote en la misma posición. */
function mergeArrays(a: Row[], b: Row[]): Row[] {
  return b.map((r, i) => merge(a[i] ?? {}, r));
}

export class CouchTable extends NoSqlTableResource {
  protected get couch(): CouchDbService { return this.svc as CouchDbService; }
  private client!: CouchClient;
  private db = '';

  private async selectTable(name: string): Promise<CouchClient> {
    this.db = name;
    this.client = await this.couch.client(this.ctx);
    return this.client;
  }

  protected async getIdsInfo(): Promise<IdInfo[]> {
    return [{ name: ID, type: 'string', required: false }];
  }

  protected async initTransaction(table: string, idFields: string[] | null, idTypes: string[] | null, requireIds = true): Promise<string[] | null> {
    await this.selectTable(table);
    return super.initTransaction(table, idFields, idTypes, requireIds);
  }

  async updateRecordsByFilter(): Promise<never> { throw new BadRequestException(NO_FILTERS); }
  async patchRecordsByFilter(): Promise<never> { throw new BadRequestException(NO_FILTERS); }
  async deleteRecordsByFilter(): Promise<never> { throw new BadRequestException(NO_FILTERS); }

  async truncateTable(table: string): Promise<unknown> {
    const c = await this.selectTable(table);
    try {
      const result = await c.allDocs(table, {});
      const out = cleanCouchRows((result.rows as Row[]) ?? [], [ID, REV], true);
      if (out.length) await c.storeDocs(table, out.map((d) => ({ [ID]: d[ID], [REV]: d[REV], _deleted: true })));
      return { success: true };
    } catch (e) {
      throw new InternalServerErrorException(`Failed to filter items from '${table}'.\n${(e as Error).message}`);
    }
  }

  async retrieveRecordsByFilter(table: string, filter: unknown, _params: Row, extras0: Extras): Promise<RecordSet> {
    const c = await this.selectTable(table);
    if (filter !== undefined && filter !== null && filter !== '' && !(Array.isArray(filter) && !filter.length)) throw new BadRequestException(NO_FILTERS);
    const extras: Extras = { ...extras0 };
    const skipSet = extras.skip !== undefined && extras.skip !== null;
    if (!skipSet) extras.skip = extras[ApiOptions.OFFSET];
    const design = extras.design;
    const view = extras.view;
    let includeDocs = phpBool(extras.include_docs ?? false) && extras.include_docs !== 'false';
    const fields = extras[ApiOptions.FIELDS] ?? null;
    try {
      let result: Row;
      if (design && view) {
        const { query, keys } = couchQuery(extras);
        result = await c.view(table, String(design), String(view), query, keys);
      } else {
        if (!includeDocs) {
          includeDocs = requireMoreFields(fields, [ID]);
          // Como DreamFactory: include_docs solo se manda cuando no hay offset.
          if (extras.skip === undefined || extras.skip === null) extras.include_docs = includeDocs;
        }
        const { query, keys } = couchQuery(extras);
        result = await c.allDocs(table, query, keys);
      }
      const rows = cleanCouchRows((result.rows as Row[]) ?? [], fields, includeDocs);
      const out: RecordSet = { rows };
      if (optBool(extras, ApiOptions.INCLUDE_COUNT) || Number.parseInt(String(result.offset ?? 0), 10) !== 0) {
        out.meta = { count: Number.parseInt(String(result.total_rows ?? 0), 10) || 0 };
      }
      return out;
    } catch (e) {
      if (e instanceof RestException) throw e;
      throw new InternalServerErrorException(`Failed to filter items from '${table}'.\n${(e as Error).message}`);
    }
  }

  private requireMore(extras: Extras): boolean { return optBool(extras, 'require_more') || extras.require_more === true; }

  protected async addToTransaction(record0: Row | null, id: unknown, extras: Extras, rollback: boolean, cont: boolean, single: boolean): Promise<unknown> {
    const fields = extras[ApiOptions.FIELDS] ?? null;
    const requireMore = this.requireMore(extras);
    const updates = extras.updates as Row | undefined;
    const c = this.client;
    const db = this.db;
    let record: Row = record0 ? { ...record0 } : {};
    try {
      switch (this.action) {
        case 'POST': {
          record = this.parseRecord(record);
          if (!Object.keys(record).length) throw new BadRequestException('No valid fields were found in record.');
          if (rollback) return this.queue(record, id);
          let result = await c.storeDoc(db, { ...record });
          if (requireMore) result = merge(record, result);
          return cleanCouch(result, fields);
        }
        case 'PUT': {
          if (updates && Object.keys(updates).length) {
            const u = { ...updates };
            delete u[ID]; delete u[REV];
            if (!Object.keys(this.parseRecord(u, true)).length) throw new BadRequestException('No valid fields were found in record.');
          }
          if (updates && Object.keys(updates).length) record = { ...updates };
          // DreamFactory no pone el id aquí y termina creando otro documento; se usa el id pedido.
          if (record[ID] === undefined && id !== null && id !== undefined) record = { [ID]: id, ...record };
          if (rollback) return this.queue(record, id);
          const parsed = this.parseRecord(record, true);
          if (!Object.keys(parsed).length) throw new BadRequestException('No valid fields were found in record.');
          record = parsed;
          if (record[REV] === undefined) {
            const old = await c.getDoc(db, String(id));
            record[REV] = old[REV] ?? null;
          }
          let result = await c.storeDoc(db, { ...record });
          if (requireMore) result = merge(record, result);
          return cleanCouch(result, fields);
        }
        case 'PATCH': {
          if (updates && Object.keys(updates).length) record = { ...updates };
          delete record[ID]; delete record[REV];
          const parsed = this.parseRecord(record, true);
          if (!Object.keys(parsed).length) throw new BadRequestException('No valid fields were found in record.');
          if (!single && !cont && !rollback) return this.queue(parsed, id);
          const old = await c.getDoc(db, String(id));
          record = merge(old, record);
          let result = await c.storeDoc(db, { ...record });
          if (rollback) this.addToRollback({ ...old, [REV]: result.rev });
          if (requireMore) result = merge(record, result);
          return cleanCouch(result, fields);
        }
        case 'DELETE': {
          if (!single && !cont && !rollback) return this.queue(null, id);
          const old = await c.getDoc(db, String(id));
          if (rollback) this.addToRollback(old);
          await c.deleteDoc(db, old);
          return cleanCouch(old, fields);
        }
        case 'GET': {
          if (!single) return this.queue(null, id);
          return cleanCouch(await c.getDoc(db, String(id)), fields);
        }
      }
    } catch (e) {
      if (e instanceof CouchError) throw new RestException(e.message, e.code || 500);
      throw e;
    }
    return [];
  }

  /** Resultado de _bulk_docs: si algún documento falló, deshace los que sí se guardaron y avisa. */
  private async bulk(docs: Row[], undo: (saved: Row[]) => Promise<void>): Promise<Row[]> {
    const result = await this.client.storeDocs(this.db, docs);
    const failed = result.filter((r) => r.error);
    if (failed.length) {
      await undo(result.filter((r) => !r.error)).catch(() => undefined);
      const f = failed[0];
      throw new PlainException(`${String(f.error)} - ${String(f.reason ?? '')} (POST /${urlencode(this.db)}/_bulk_docs [])`, 409, 500);
    }
    return result;
  }

  protected async commitTransaction(extras: Extras): Promise<unknown[] | null> {
    if (!this.batchRecords.length && !this.batchIds.length) return null;
    const fields = extras[ApiOptions.FIELDS] ?? null;
    const requireMore = this.requireMore(extras);
    const c = this.client;
    const db = this.db;
    let out: Row[] = [];
    try {
      switch (this.action) {
        case 'POST': {
          const docs = this.batchRecords.map((r) => ({ ...r }));
          let result = await this.bulk(docs, async (saved) => {
            await c.storeDocs(db, saved.map((s) => ({ [ID]: s.id, [REV]: s.rev, _deleted: true })));
          });
          if (requireMore) result = mergeArrays(docs, result);
          out = cleanCouchRows(result, fields, false);
          break;
        }
        case 'PUT': {
          const docs: Row[] = [];
          const olds: Row[] = [];
          for (const r of this.batchRecords) {
            const doc = { ...r };
            const old = await c.getDoc(db, String(doc[ID]));
            olds.push(old);
            if (doc[REV] === undefined) doc[REV] = old[REV];
            docs.push(doc);
          }
          let result = await this.bulk(docs, async (saved) => this.restore(olds, saved));
          if (requireMore) result = mergeArrays(docs, result);
          out = cleanCouchRows(result, fields, false);
          break;
        }
        case 'PATCH': {
          const found = await c.allDocs(db, { include_docs: 'true' }, this.batchIds);
          const docs: Row[] = [];
          const olds: Row[] = [];
          (found.rows as Row[]).forEach((row, i) => {
            if (!row.doc) throw new CouchError(`Object Not Found (GET /${urlencode(db)}/${urlencode(String(this.batchIds[i]))} [])`, 404);
            olds.push(row.doc as Row);
            docs.push(merge(row.doc as Row, this.batchRecords[i] ?? {}));
          });
          let result = await this.bulk(docs, async (saved) => this.restore(olds, saved));
          if (requireMore) result = mergeArrays(docs, result);
          out = cleanCouchRows(result, fields, false);
          break;
        }
        case 'DELETE': {
          const query: Row = { include_docs: JSON.stringify(requireMore) };
          const found = await c.allDocs(db, query, this.batchIds);
          out = cleanCouchRows((found.rows as Row[]) ?? [], fields, true);
          const targets = ((found.rows as Row[]) ?? []).filter((r) => !r.error).map((r) => ({
            [ID]: r.id, [REV]: (r.value as Row | undefined)?.rev, _deleted: true,
          }));
          const olds = ((found.rows as Row[]) ?? []).filter((r) => r.doc).map((r) => r.doc as Row);
          const result = await this.bulk(targets, async (saved) => this.restore(olds, saved));
          if (!out.length) out = cleanCouchRows(result, fields, false);
          break;
        }
        case 'GET': {
          const query: Row = { include_docs: JSON.stringify(requireMore) };
          const found = await c.allDocs(db, query, this.batchIds);
          out = cleanCouchRows((found.rows as Row[]) ?? [], fields, true);
          if (this.batchIds.length !== out.length) throw new BadRequestException('Batch Error: Not all requested records could be retrieved.');
          break;
        }
      }
    } catch (e) {
      throw rawError(e);
    } finally {
      this.batchIds = [];
      this.batchRecords = [];
    }
    return out;
  }

  /** Vuelve a dejar los documentos como estaban (con la revisión nueva de los que se guardaron). */
  private async restore(olds: Row[], saved: Row[]): Promise<void> {
    const docs: Row[] = [];
    for (const s of saved) {
      const old = olds.find((o) => o[ID] === s.id);
      if (!old) continue;
      const doc: Row = { ...old, [REV]: s.rev };
      delete doc._deleted;
      docs.push(doc);
    }
    if (docs.length) await this.client.storeDocs(this.db, docs);
  }

  protected async rollbackTransaction(): Promise<void> {
    if (!this.rollbackRecords.length) return;
    const recs = this.rollbackRecords as Row[];
    this.rollbackRecords = [];
    switch (this.action) {
      case 'POST':
        await this.client.storeDocs(this.db, recs.map((r) => ({ [ID]: r[ID], [REV]: r[REV], _deleted: true }))).catch(() => undefined);
        break;
      case 'PUT':
      case 'PATCH':
        await this.client.storeDocs(this.db, recs).catch(() => undefined);
        break;
      case 'DELETE':
        // Un documento borrado se vuelve a crear sin revisión.
        await this.client.storeDocs(this.db, recs.map((r) => { const d = { ...r }; delete d[REV]; return d; })).catch(() => undefined);
        break;
    }
  }
}

export const COUCH_TYPE = noSqlServiceType('couchdb', COUCH_SPEC, (info: ServiceInfo) => new CouchDbService(info), validateCouch);
