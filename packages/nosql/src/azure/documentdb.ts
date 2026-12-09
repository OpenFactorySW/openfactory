import type { Container, CosmosClient, ItemDefinition, PartitionKeyDefinition, SqlParameter } from '@azure/cosmos';
import {
  ApiOptions, BadRequestException, InternalServerErrorException, NotFoundException, RestException, ValidationException, parseFilter,
  type HandlerContext, type Row, type ServiceInfo,
} from '@openfactory/core';
import type { ConfigTableSpec } from '@openfactory/system';
import { NoSqlService, noSqlServiceType, type NoSqlField } from '../base/service.ts';
import { NoSqlTableResource, optBool, type Extras, type IdInfo } from '../base/table.ts';
import { cleanRecord, getPath, interpretRecordValues, isPlainObject, phpEmpty, splitComma, type RecordSet } from '../base/util.ts';

/**
 * Servicio azure_documentdb (df-azure, Apache-2.0) escrito sobre @azure/cosmos (Azure Cosmos DB, API SQL).
 * Cada colección (contenedor) es una tabla; los documentos se identifican por "id".
 *
 * Diferencias a propósito con DreamFactory 2.14:
 * - GET de una tabla funciona: en DreamFactory 2.14.2 falla siempre (usa una clase "Conn" que no importa).
 * - Los contenedores nuevos usan /id como clave de partición si no se indica otra (Cosmos DB ya no admite contenedores sin partición).
 * - PATCH por id mezcla con el documento guardado (DreamFactory lo reemplaza entero).
 * - El filtro se traduce con el analizador común de OpenFactory a SQL de Cosmos con parámetros.
 */

export const DOCUMENTDB_SPEC: ConfigTableSpec = {
  table: 'documentdb_config',
  fields: ['uri', 'key', 'database'],
  encrypted: ['key'], masked: ['key'],
};

const ID_FIELD = 'id';

function validateDocDb(cfg: Row): void {
  const errors: Record<string, string[]> = {};
  if (phpEmpty(cfg.uri)) errors.uri = ['The uri field is required.'];
  if (phpEmpty(cfg.key)) errors.key = ['The key field is required.'];
  if (Object.keys(errors).length) throw new ValidationException(errors);
}

const clients = new Map<string, CosmosClient>();

function cosmosError(e: unknown, id?: string): Error {
  if (e instanceof RestException) return e;
  const err = e as { code?: number | string; message?: string; body?: { message?: string } };
  const code = Number(err.code);
  const msg = (err.body?.message ?? err.message ?? String(e)).split('\n')[0];
  if (code === 404) return new NotFoundException(id !== undefined ? `Record with id '${id}' not found.` : msg);
  if (code === 409) return new RestException(id !== undefined ? `Record with id '${id}' already exists.` : msg, 409);
  if (code >= 400 && code < 500) return new RestException(msg, code);
  return new InternalServerErrorException(msg);
}

type FilterNode = ReturnType<typeof parseFilter>;

function prop(field: string): string {
  return 'c' + field.split('.').map((p) => (/^[A-Za-z_]\w*$/.test(p) ? `.${p}` : `["${p.replace(/"/g, '\\"')}"]`)).join('');
}

/** Filtro DF a SQL de Cosmos con parámetros @p1, @p2... */
function cosmosWhere(node: FilterNode, params: SqlParameter[], named: Row): string {
  if (node.k === 'and' || node.k === 'or') return `(${cosmosWhere(node.l, params, named)} ${node.k.toUpperCase()} ${cosmosWhere(node.r, params, named)})`;
  if (node.k === 'not') return `NOT (${cosmosWhere(node.e, params, named)})`;
  const n = node as Extract<FilterNode, { k: 'cmp' }>;
  const f = prop(n.field);
  const p = (v: unknown): string => {
    if (typeof v === 'string' && v.startsWith(':')) {
      if (v in named) v = named[v];
      else if (v.slice(1) in named) v = named[v.slice(1)];
    }
    const name = `@p${params.length + 1}`;
    params.push({ name, value: v as never });
    return name;
  };
  switch (n.op) {
    case 'is null': return `(NOT IS_DEFINED(${f}) OR IS_NULL(${f}))`;
    case 'is not null': return `(IS_DEFINED(${f}) AND NOT IS_NULL(${f}))`;
    case 'in': return `${f} IN (${(n.value as unknown[]).map(p).join(', ')})`;
    case 'not in': return `NOT (${f} IN (${(n.value as unknown[]).map(p).join(', ')}))`;
    case 'between': { const [a, b] = n.value as unknown[]; return `(${f} >= ${p(a)} AND ${f} <= ${p(b)})`; }
    case 'contains': return `CONTAINS(${f}, ${p(String(n.value))})`;
    case 'starts with': return `STARTSWITH(${f}, ${p(String(n.value))})`;
    case 'ends with': return `ENDSWITH(${f}, ${p(String(n.value))})`;
    case 'like': return `${f} LIKE ${p(n.value)}`;
    case 'not like': return `NOT (${f} LIKE ${p(n.value)})`;
    default:
      if (n.value === null) return n.op === '!=' ? `(IS_DEFINED(${f}) AND NOT IS_NULL(${f}))` : `(NOT IS_DEFINED(${f}) OR IS_NULL(${f}))`;
      return `${f} ${n.op} ${p(n.value)}`;
  }
}

export class DocumentDbService extends NoSqlService {
  static spec = DOCUMENTDB_SPEC;
  protected tableResource() { return DocumentDbTable as never; }

  async client(ctx: HandlerContext): Promise<{ client: CosmosClient; database: string }> {
    const cfg = await this.config(ctx);
    const uri = String(cfg.uri ?? '');
    const key = String(cfg.key ?? '');
    const database = String(cfg.database ?? '');
    if (!uri) throw new InternalServerErrorException('Azure DocumentDB URI is missing. Check the service configuration.');
    if (!key) throw new InternalServerErrorException('Azure DocumentDB Key is missing. Check the service configuration.');
    if (!database) throw new InternalServerErrorException('Azure DocumentDB Database is missing. Check the service configuration.');
    const sig = JSON.stringify([uri, key]);
    let client = clients.get(sig);
    if (!client) {
      const { CosmosClient: Ctor } = await import('@azure/cosmos');
      client = new Ctor({ endpoint: uri, key, connectionPolicy: { enableEndpointDiscovery: !uri.startsWith('http:') } });
      clients.set(sig, client);
    }
    return { client, database };
  }

  async container(ctx: HandlerContext, name: string): Promise<Container> {
    const { client, database } = await this.client(ctx);
    return client.database(database).container(name);
  }

  async tableNames(ctx: HandlerContext): Promise<string[]> {
    const { client, database } = await this.client(ctx);
    try {
      const { resources } = await client.database(database).containers.readAll().fetchAll();
      return resources.map((c) => c.id);
    } catch (e) { throw cosmosError(e); }
  }

  async tableFields(): Promise<NoSqlField[]> {
    return [{ name: ID_FIELD, db_type: 'string', type: 'string', is_primary_key: true, auto_increment: false, allow_null: true }];
  }

  async tableNative(ctx: HandlerContext, name: string): Promise<unknown> {
    try { return JSON.parse(JSON.stringify((await (await this.container(ctx, name)).read()).resource ?? [])); } catch { return []; }
  }

  async createTable(ctx: HandlerContext, name: string, def: Row): Promise<void> {
    if (!name) throw new InternalServerErrorException('No valid name exist in the received table schema.');
    const { client, database } = await this.client(ctx);
    const native = isPlainObject(def.native) ? def.native : {};
    const body: Row = { id: name, partitionKey: (native.partitionKey as PartitionKeyDefinition | undefined) ?? { paths: ['/id'], kind: 'Hash' } };
    if (native.indexingPolicy) body.indexingPolicy = native.indexingPolicy;
    try { await client.database(database).containers.create(body as never); } catch (e) { throw cosmosError(e); }
  }

  async updateTable(ctx: HandlerContext, name: string, def: Row): Promise<void> {
    const native = isPlainObject(def.native) ? def.native : {};
    if (!native.indexingPolicy) return;
    const c = await this.container(ctx, name);
    const cur = (await c.read()).resource as unknown as Row;
    try { await c.replace({ ...cur, indexingPolicy: native.indexingPolicy } as never); } catch (e) { throw cosmosError(e); }
  }

  async dropTable(ctx: HandlerContext, name: string): Promise<void> {
    try { await (await this.container(ctx, name)).delete(); } catch (e) { throw cosmosError(e); }
  }
}

export class DocumentDbTable extends NoSqlTableResource {
  protected get docdb(): DocumentDbService { return this.svc as DocumentDbService; }
  private cont: Container | null = null;
  private pkPath: string[] = ['id'];

  protected async getIdsInfo(): Promise<IdInfo[]> { return [{ name: ID_FIELD, type: 'string', required: false }]; }

  private async open(table: string): Promise<Container> {
    const c = await this.docdb.container(this.ctx, table);
    try {
      const def = (await c.read()).resource;
      const path = def?.partitionKey?.paths?.[0] ?? '/id';
      this.pkPath = path.replace(/^\//, '').split('/');
    } catch (e) { throw cosmosError(e); }
    this.cont = c;
    return c;
  }

  protected async initTransaction(table: string, idFields: string[] | null, idTypes: string[] | null, requireIds = true): Promise<string[] | null> {
    const out = await super.initTransaction(table, idFields, idTypes, requireIds);
    await this.open(table);
    return out;
  }

  private pkOf(doc: Row): unknown { return getPath(doc, this.pkPath.join('.')); }

  /** Lee un documento por id; si la partición no es /id, primero se busca su clave de partición. */
  private async find(id: string): Promise<Row | null> {
    const c = this.cont!;
    if (this.pkPath.join('/') === 'id') {
      try {
        const r = await c.item(id, id).read<Row>();
        return (r.resource as Row | undefined) ?? null;
      } catch (e) { if (Number((e as { code?: number }).code) === 404) return null; throw cosmosError(e, id); }
    }
    const { resources } = await c.items.query<Row>({ query: 'SELECT * FROM c WHERE c.id = @id', parameters: [{ name: '@id', value: id }] }).fetchAll();
    return resources[0] ?? null;
  }

  async retrieveRecordsByFilter(table: string, filter: unknown, params: Row, extras: Extras): Promise<RecordSet> {
    const c = await this.open(table);
    const fields = extras[ApiOptions.FIELDS];
    const limit = Number.parseInt(String(extras[ApiOptions.LIMIT] ?? 0), 10) || this.maxRecords();
    const offset = Number.parseInt(String(extras[ApiOptions.OFFSET] ?? 0), 10) || 0;
    const orderBy = String(extras.order_by ?? extras[ApiOptions.ORDER] ?? '').trim();
    const sqlParams: SqlParameter[] = [];
    const named = interpretRecordValues(params ?? {}, this.ctx.session);
    const f = typeof filter === 'string' ? (this.ctx.session.replaceLookups(filter, false) as string) : '';
    const where = f.trim() ? ` WHERE ${cosmosWhere(parseFilter(f), sqlParams, named)}` : '';
    let order = '';
    if (orderBy) {
      if (orderBy.includes(';')) throw new BadRequestException('Invalid order by clause in request.');
      order = ' ORDER BY ' + orderBy.split(',').map((o) => {
        const [fld, dir] = o.trim().split(/\s+/);
        return `${prop(fld)} ${dir && /^desc$/i.test(dir) ? 'DESC' : 'ASC'}`;
      }).join(', ');
    }
    const query = `SELECT * FROM c${where}${order} OFFSET ${offset} LIMIT ${limit}`;
    let docs: Row[];
    try {
      docs = (await c.items.query<Row>({ query, parameters: sqlParams }).fetchAll()).resources;
    } catch (e) { throw cosmosError(e); }
    const rows = docs.map((d) => cleanRecord(d, phpEmpty(fields) ? '*' : fields, ID_FIELD));
    const out: RecordSet = { rows };
    if (optBool(extras, ApiOptions.INCLUDE_COUNT)) out.meta = { count: docs.length };
    return out;
  }

  protected async addToTransaction(record0: Row | null, id0: unknown, extras: Extras, rollback: boolean): Promise<unknown> {
    const fields = extras[ApiOptions.FIELDS] ?? null;
    const requireMore = extras.require_more === true;
    const updates = extras.updates as Row | undefined;
    const c = this.cont!;
    const id = id0 === null || id0 === undefined ? undefined : String(isPlainObject(id0) ? id0[ID_FIELD] : id0);
    let record: Row = record0 ? { ...record0 } : {};
    try {
      switch (this.action) {
        case 'POST': {
          if (phpEmpty(record)) throw new BadRequestException('No valid fields were found in record.');
          const doc = this.parseRecord(record);
          if (id !== undefined) doc[ID_FIELD] = id;
          const r = await c.items.create<ItemDefinition>(doc as ItemDefinition);
          const saved = r.resource as unknown as Row;
          if (rollback) this.addToRollback(saved);
          return requireMore ? cleanRecord(saved, fields, ID_FIELD) : { [ID_FIELD]: saved[ID_FIELD] };
        }
        case 'PUT':
        case 'PATCH': {
          if (updates && !phpEmpty(updates)) record = { ...updates };
          if (id === undefined) throw new BadRequestException('No valid identifier found in record.');
          record[ID_FIELD] = id;
          const old = await this.find(id);
          if (!old && !(this.action === 'PUT' && this.svc.upsertAllowed)) throw new NotFoundException(`Record with id '${id}' not found.`);
          if (rollback && old) this.addToRollback(old);
          let doc = this.parseRecord(record);
          if (this.action === 'PATCH' && old) {
            const base = { ...old };
            for (const k of ['_rid', '_self', '_etag', '_attachments', '_ts']) delete base[k];
            doc = { ...base, ...doc };
          }
          const r = old ? await c.item(id, this.pkOf(old) as never).replace(doc as ItemDefinition) : await c.items.upsert(doc as ItemDefinition);
          const saved = r.resource as unknown as Row;
          return requireMore ? cleanRecord(saved, fields, ID_FIELD) : { [ID_FIELD]: id };
        }
        case 'DELETE': {
          if (id === undefined) throw new BadRequestException('No valid identifier found in record.');
          const old = await this.find(id);
          if (!old) throw new NotFoundException(`Record with id '${id}' not found.`);
          if (rollback) this.addToRollback(old);
          await c.item(id, this.pkOf(old) as never).delete();
          return requireMore ? cleanRecord(old, fields, ID_FIELD) : { [ID_FIELD]: id };
        }
        case 'GET': {
          if (id === undefined) throw new BadRequestException('No valid identifier found in record.');
          const doc = await this.find(id);
          if (!doc) throw new NotFoundException(`Record with id '${id}' not found.`);
          return cleanRecord(doc, phpEmpty(fields) ? '*' : fields, ID_FIELD);
        }
      }
    } catch (e) { throw cosmosError(e, id); }
    return [];
  }

  protected async commitTransaction(): Promise<unknown[] | null> { return null; }

  protected async rollbackTransaction(): Promise<void> {
    const recs = this.rollbackRecords as Row[];
    this.rollbackRecords = [];
    const c = this.cont;
    if (!c) return;
    for (const rr of recs) {
      const id = String(rr[ID_FIELD] ?? '');
      if (!id) continue;
      try {
        if (this.action === 'POST') await c.item(id, this.pkOf(rr) as never).delete();
        else await c.items.upsert(rr as ItemDefinition);
      } catch { /* se sigue con el resto */ }
    }
  }
}

void splitComma;

export const DOCUMENTDB_TYPE = noSqlServiceType('azure_documentdb', DOCUMENTDB_SPEC, (info: ServiceInfo) => new DocumentDbService(info), validateDocDb);
