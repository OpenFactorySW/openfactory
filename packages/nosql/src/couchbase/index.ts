import type { Bucket, Cluster, Collection } from 'couchbase';
import {
  ApiOptions, BadRequestException, InternalServerErrorException, NotFoundException, RestException, parseFilter,
  type HandlerContext, type Row, type ServiceInfo,
} from '@openfactory/core';
import type { ConfigTableSpec } from '@openfactory/system';
import { NoSqlService, noSqlServiceType, type NoSqlField } from '../base/service.ts';
import { NoSqlTableResource, optBool, type Extras, type IdInfo } from '../base/table.ts';
import { interpretRecordValues, isPlainObject, phpEmpty, splitComma, type RecordSet } from '../base/util.ts';

/**
 * Servicio couchbase (df-couchbase, Apache-2.0) escrito sobre el SDK oficial de Couchbase para Node.
 * Cada bucket es una tabla; los documentos se identifican por su clave (_id) y las lecturas por filtro usan N1QL.
 *
 * Diferencias a propósito con DreamFactory 2.14:
 * - El filtro se traduce con el analizador común de OpenFactory a N1QL con parámetros posicionales.
 * - order también se acepta como order_by (DreamFactory solo lee order_by).
 * - Clave inexistente responde 404 y clave repetida 409 (DreamFactory responde 500 con el texto del SDK).
 * - PUT con require_more devuelve el registro (DreamFactory intenta mezclar el resultado del SDK y falla).
 */

export const COUCHBASE_SPEC: ConfigTableSpec = {
  table: 'couchbase_config',
  fields: ['host', 'port', 'username', 'password'],
  encrypted: ['password'], masked: ['password'],
  casts: { port: 'integer' },
};

const ID_FIELD = '_id';
/** Propiedades editables de un bucket (CouchbaseConnection::$editableBucketProperties). */
const BUCKET_PROPS = ['bucketType', 'authType', 'saslPassword', 'proxyPort', 'replicaIndex', 'autoCompactionDefined', 'replicaNumber', 'evictionPolicy', 'flushEnabled', 'ramQuotaMB'];

const clusters = new Map<string, Promise<Cluster>>();

async function sdk(): Promise<typeof import('couchbase')> { return import('couchbase'); }

function bq(name: string): string { return `\`${name.replace(/`/g, '``')}\``; }

function cbError(e: unknown, id?: unknown): Error {
  if (e instanceof RestException) return e;
  const name = (e as Error)?.constructor?.name ?? '';
  const msg = (e as Error)?.message ?? String(e);
  if (name === 'DocumentNotFoundError') return new NotFoundException(id !== undefined ? `Record with identifier '${String(id)}' not found.` : msg);
  if (name === 'DocumentExistsError') return new RestException(id !== undefined ? `Record with identifier '${String(id)}' already exists.` : msg, 409);
  return new InternalServerErrorException(msg);
}

type FilterNode = ReturnType<typeof parseFilter>;

/** Filtro DF a condición N1QL con parámetros posicionales ($1, $2...). */
function n1qlWhere(node: FilterNode, params: unknown[], named: Row): string {
  if (node.k === 'and' || node.k === 'or') return `(${n1qlWhere(node.l, params, named)} ${node.k.toUpperCase()} ${n1qlWhere(node.r, params, named)})`;
  if (node.k === 'not') return `NOT (${n1qlWhere(node.e, params, named)})`;
  const n = node as Extract<FilterNode, { k: 'cmp' }>;
  const field = n.field === ID_FIELD ? 'meta().id' : n.field.split('.').map(bq).join('.');
  const p = (v: unknown): string => {
    if (typeof v === 'string' && v.startsWith(':')) {
      if (v in named) v = named[v];
      else if (v.slice(1) in named) v = named[v.slice(1)];
    }
    params.push(v);
    return `$${params.length}`;
  };
  switch (n.op) {
    case 'is null': return `${field} IS NULL`;
    case 'is not null': return `${field} IS NOT NULL`;
    case 'in': return `${field} IN [${(n.value as unknown[]).map(p).join(', ')}]`;
    case 'not in': return `${field} NOT IN [${(n.value as unknown[]).map(p).join(', ')}]`;
    case 'between': { const [a, b] = n.value as unknown[]; return `${field} BETWEEN ${p(a)} AND ${p(b)}`; }
    case 'contains': return `${field} LIKE ${p(`%${String(n.value)}%`)}`;
    case 'starts with': return `${field} LIKE ${p(`${String(n.value)}%`)}`;
    case 'ends with': return `${field} LIKE ${p(`%${String(n.value)}`)}`;
    case 'like': return `${field} LIKE ${p(n.value)}`;
    case 'not like': return `${field} NOT LIKE ${p(n.value)}`;
    default:
      if (n.value === null) return n.op === '!=' ? `${field} IS NOT NULL` : `${field} IS NULL`;
      return `${field} ${n.op} ${p(n.value)}`;
  }
}

/** cleanRecord de df-couchbase: '*' todo; si no, los campos pedidos más _id. */
function cleanDoc(record: Row, include: unknown): Row {
  if (include === '*') return record;
  const list = phpEmpty(include) ? [] : (Array.isArray(include) ? (include as string[]) : splitComma(include));
  if (!list.includes(ID_FIELD)) list.push(ID_FIELD);
  const out: Row = {};
  for (const k of list) out[k] = record[k] ?? null;
  return out;
}

export class CouchbaseService extends NoSqlService {
  static spec = COUCHBASE_SPEC;
  protected tableResource() { return CouchbaseTable as never; }

  async cluster(ctx: HandlerContext): Promise<Cluster> {
    const cfg = await this.config(ctx);
    const host = String(cfg.host || '127.0.0.1').trim();
    const port = Number(cfg.port) || 8091;
    const sig = JSON.stringify([host, port, cfg.username, cfg.password]);
    let p = clusters.get(sig);
    if (!p) {
      // 8091 es el puerto de administración que usaba DreamFactory; el SDK arranca por los puertos por defecto.
      const conn = host.includes('://') ? host : `couchbase://${host}${port !== 8091 ? `:${port}` : ''}`;
      p = sdk().then((cb) => cb.connect(conn, { username: String(cfg.username ?? ''), password: String(cfg.password ?? '') }));
      clusters.set(sig, p);
      p.catch(() => clusters.delete(sig));
    }
    try { return await p; } catch (e) { throw new InternalServerErrorException(`Failed to connect to Couchbase.\n${(e as Error).message}`); }
  }

  async bucket(ctx: HandlerContext, name: string): Promise<{ bucket: Bucket; collection: Collection; cluster: Cluster }> {
    const cluster = await this.cluster(ctx);
    const bucket = cluster.bucket(name);
    return { bucket, collection: bucket.defaultCollection(), cluster };
  }

  async tableNames(ctx: HandlerContext): Promise<string[]> {
    try { return (await (await this.cluster(ctx)).buckets().getAllBuckets()).map((b) => b.name); } catch (e) { throw cbError(e); }
  }

  async tableFields(): Promise<NoSqlField[]> {
    return [{ name: ID_FIELD, db_type: 'string', type: 'string', is_primary_key: true, auto_increment: false, allow_null: true }];
  }

  async tableNative(ctx: HandlerContext, name: string): Promise<unknown> {
    try {
      const b = (await (await this.cluster(ctx)).buckets().getBucket(name)) as unknown as Row;
      const out = JSON.parse(JSON.stringify(b)) as Row;
      if ('saslPassword' in out) out.saslPassword = '********';
      return out;
    } catch { return []; }
  }

  private bucketSettings(name: string, def: Row): Row {
    const native = isPlainObject(def.native) ? def.native : {};
    const s: Row = { name, ramQuotaMB: 100 };
    for (const p of BUCKET_PROPS) {
      const v = def[p] ?? native[p];
      if (v !== undefined && v !== null) s[p] = v;
    }
    if (s.bucketType === 'membase') s.bucketType = 'couchbase';
    delete s.authType; delete s.saslPassword; delete s.proxyPort; delete s.autoCompactionDefined;
    return s;
  }

  async createTable(ctx: HandlerContext, name: string, def: Row): Promise<void> {
    if (!name) throw new InternalServerErrorException('No valid name exist in the received table schema.');
    const cluster = await this.cluster(ctx);
    try {
      await cluster.buckets().createBucket(this.bucketSettings(name, def) as never);
    } catch (e) { throw cbError(e); }
    // El bucket tarda en estar listo; se espera a que acepte operaciones.
    const coll = cluster.bucket(name).defaultCollection();
    for (let i = 0; i < 40; i++) {
      try { await coll.exists('__openfactory_ready__', { timeout: 1000 }); return; } catch { await new Promise((r) => setTimeout(r, 500)); }
    }
  }

  async updateTable(ctx: HandlerContext, name: string, def: Row): Promise<void> {
    const cluster = await this.cluster(ctx);
    const cur = (await cluster.buckets().getBucket(name)) as unknown as Row;
    try { await cluster.buckets().updateBucket({ ...cur, ...this.bucketSettings(name, def), ramQuotaMB: def.ramQuotaMB ?? cur.ramQuotaMB } as never); } catch (e) {
      throw new InternalServerErrorException(`Bucket update failed. ${(e as Error).message}`);
    }
  }

  async dropTable(ctx: HandlerContext, name: string): Promise<void> {
    try { await (await this.cluster(ctx)).buckets().dropBucket(name); } catch (e) { throw cbError(e); }
  }
}

export class CouchbaseTable extends NoSqlTableResource {
  protected get cb(): CouchbaseService { return this.svc as CouchbaseService; }
  private coll: Collection | null = null;

  protected async getIdsInfo(): Promise<IdInfo[]> { return [{ name: ID_FIELD, type: 'string', required: true }]; }

  protected async initTransaction(table: string, idFields: string[] | null, idTypes: string[] | null, requireIds = true): Promise<string[] | null> {
    const out = await super.initTransaction(table, idFields, idTypes, requireIds);
    this.coll = (await this.cb.bucket(this.ctx, table)).collection;
    return out;
  }

  private async query(table: string, n1ql: string, params: unknown[]): Promise<{ rows: Row[]; resultCount: number }> {
    const { cluster } = await this.cb.bucket(this.ctx, table);
    const run = async () => {
      const r = await cluster.query(n1ql, params.length ? { parameters: params } : {});
      return { rows: r.rows as Row[], resultCount: Number(r.meta.metrics?.resultCount ?? r.rows.length) };
    };
    try {
      return await run();
    } catch (e) {
      // Sin índice primario: se crea y se repite la consulta, como DreamFactory.
      if (/index/i.test((e as Error).message ?? '')) {
        await cluster.queryIndexes().createPrimaryIndex(table, { ignoreIfExists: true });
        return run();
      }
      throw e;
    }
  }

  async retrieveRecordsByFilter(table: string, filter: unknown, params: Row, extras: Extras): Promise<RecordSet> {
    this.transactionTable = table;
    const fields = extras[ApiOptions.FIELDS];
    const limit = Number.parseInt(String(extras[ApiOptions.LIMIT] ?? 0), 10) || this.maxRecords();
    const offset = Number.parseInt(String(extras[ApiOptions.OFFSET] ?? 0), 10) || 0;
    const orderBy = String(extras.order_by ?? extras[ApiOptions.ORDER] ?? '').trim();
    const groupBy = String(extras.group_by ?? extras[ApiOptions.GROUP] ?? '').trim();
    const cleaned = (fields === '*' ? ['*'] : splitComma(fields ?? '')).filter((f) => f.toLowerCase() !== ID_FIELD);
    let select = cleaned.map((f) => (f === '*' || /[()\s]/.test(f) ? f : f.split('.').map(bq).join('.'))).join(',');
    if (!groupBy) select = select ? `${select},meta().id as _id` : 'meta().id as _id';
    const values: unknown[] = [];
    const named = interpretRecordValues(params ?? {}, this.ctx.session);
    let where = '';
    const f = typeof filter === 'string' ? (this.ctx.session.replaceLookups(filter, false) as string) : '';
    if (f.trim()) where = ` WHERE ${n1qlWhere(parseFilter(f), values, named)}`;
    for (const k of [orderBy, groupBy]) if (k.includes(';')) throw new BadRequestException('Invalid order by clause in request.');
    const n1ql = `SELECT ${select} FROM ${bq(table)}${where}${groupBy ? ` GROUP BY ${groupBy}` : ''}${orderBy ? ` ORDER BY ${orderBy}` : ''} LIMIT ${limit}${offset ? ` OFFSET ${offset}` : ''}`;
    let res: { rows: Row[]; resultCount: number };
    try { res = await this.query(table, n1ql, values); } catch (e) { throw cbError(e); }
    const docs = res.rows.map((r) => {
      if (isPlainObject(r[table])) {
        const doc = { ...(r[table] as Row) };
        delete doc[ID_FIELD];
        return '_id' in r ? { [ID_FIELD]: r._id, ...doc } : doc;
      }
      return r;
    });
    const rows = docs.map((d) => (groupBy ? cleanDoc(d, fields === '*' ? '*' : fields) : cleanDoc(d, fields === '*' ? '*' : fields)));
    const out: RecordSet = { rows };
    if (optBool(extras, ApiOptions.INCLUDE_COUNT)) out.meta = { count: res.resultCount };
    return out;
  }

  protected async addToTransaction(record0: Row | null, id: unknown, extras: Extras, rollback: boolean): Promise<unknown> {
    const fields = extras[ApiOptions.FIELDS] ?? null;
    const requireMore = extras.require_more === true;
    const updates = extras.updates as Row | undefined;
    const coll = this.coll!;
    const key = String(id);
    let record: Row = record0 ? { ...record0 } : {};
    try {
      switch (this.action) {
        case 'POST': {
          if (phpEmpty(record)) throw new BadRequestException('No valid fields were found in record.');
          delete record[ID_FIELD];
          record = this.parseRecord(record);
          await coll.insert(key, record);
          if (rollback) this.addToRollback({ [ID_FIELD]: key });
          return cleanDoc(requireMore ? { ...record, [ID_FIELD]: key } : { [ID_FIELD]: key }, fields);
        }
        case 'PUT': {
          if (updates && !phpEmpty(updates)) record = { ...updates, [ID_FIELD]: key };
          if (phpEmpty(record)) throw new BadRequestException('No valid fields were found in record.');
          if (rollback) this.addToRollback({ [ID_FIELD]: key, ...((await coll.get(key)).content as Row) });
          const doc = this.parseRecord(record);
          if (this.svc.upsertAllowed) await coll.upsert(key, doc); else await coll.replace(key, doc);
          return cleanDoc(requireMore ? { ...doc, [ID_FIELD]: key } : { [ID_FIELD]: key }, fields);
        }
        case 'PATCH': {
          if (updates && !phpEmpty(updates)) record = { ...updates };
          record[ID_FIELD] = key;
          const old = (await coll.get(key)).content as Row;
          const doc = { ...old, ...this.parseRecord(record) };
          await coll.replace(key, doc);
          if (rollback) this.addToRollback({ [ID_FIELD]: key, ...old });
          return cleanDoc(requireMore ? doc : { [ID_FIELD]: key }, fields);
        }
        case 'DELETE': {
          const old = { [ID_FIELD]: key, ...((await coll.get(key)).content as Row) };
          if (rollback) this.addToRollback(old);
          await coll.remove(key);
          return cleanDoc(old, fields);
        }
        case 'GET': {
          const doc = { [ID_FIELD]: key, ...((await coll.get(key)).content as Row) };
          return cleanDoc(doc, fields);
        }
      }
    } catch (e) { throw cbError(e, key); }
    return [];
  }

  protected async commitTransaction(): Promise<unknown[] | null> { return null; }

  protected async rollbackTransaction(): Promise<void> {
    const recs = this.rollbackRecords as Row[];
    this.rollbackRecords = [];
    const coll = this.coll;
    if (!coll) return;
    for (const rr of recs) {
      const id = String(rr[ID_FIELD] ?? '');
      if (!id) continue;
      const doc = { ...rr };
      delete doc[ID_FIELD];
      try {
        if (this.action === 'POST') await coll.remove(id);
        else if (this.action === 'DELETE') await coll.insert(id, doc);
        else await coll.replace(id, doc);
      } catch { /* se sigue con el resto */ }
    }
  }
}

export async function purgeCouchbase(): Promise<void> {
  const all = [...clusters.values()];
  clusters.clear();
  await Promise.all(all.map((p) => p.then((c) => c.close()).catch(() => undefined)));
}

export const COUCHBASE_TYPE = noSqlServiceType('couchbase', COUCHBASE_SPEC, (info: ServiceInfo) => new CouchbaseService(info));
