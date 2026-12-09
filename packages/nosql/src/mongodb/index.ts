import {
  ApiOptions, BadRequestException, BaseRestService, InternalServerErrorException, NotFoundException, PlainException, RestException,
  type HandlerContext, type Row, type ServiceInfo,
} from '@openfactory/core';
import type { ConfigTableSpec } from '@openfactory/system';
import { Binary, Decimal128, Double, Int32, Long, MongoClient, ObjectId, Timestamp, type Collection, type Document, type Filter } from 'mongodb';
import { NoSqlService, noSqlServiceType, type NoSqlField } from '../base/service.ts';
import { NoSqlTableResource, optBool, type Extras, type IdInfo } from '../base/table.ts';
import { cleanRecord, interpretFilterValue, interpretRecordValues, isNumeric, isPlainObject, phpEmpty, printR, removeIds, splitComma, type RecordSet } from '../base/util.ts';

/**
 * Servicio mongodb (df-mongodb, Apache-2.0) sobre el driver oficial de Node.
 * Colecciones como tablas, _id como clave, filtros DF traducidos a consultas de MongoDB.
 */

const ID = '_id';

export const MONGO_SPEC: ConfigTableSpec = {
  table: 'mongodb_config',
  fields: ['dsn', 'options', 'driver_options', 'host', 'port', 'database', 'username', 'password'],
  encrypted: ['username', 'password'], masked: ['password'],
  casts: { port: 'integer', options: 'array', driver_options: 'array' },
};

/** Base de datos desde la configuración (database, options.db/database o la ruta del dsn). */
export function databaseOf(cfg: Row): string {
  if (!phpEmpty(cfg.database)) return String(cfg.database);
  const opts = isPlainObject(cfg.options) ? cfg.options : {};
  if (!phpEmpty(opts.db)) return String(opts.db);
  if (!phpEmpty(opts.database)) return String(opts.database);
  const dsn = String(cfg.dsn ?? '');
  const rest = dsn.slice(10);
  const slash = rest.indexOf('/');
  if (slash < 0) return '';
  let db = rest.slice(slash);
  const q = db.indexOf('?');
  if (q >= 0) db = db.slice(0, q);
  return db.replace(/^\/+|\/+$/g, '');
}

function validateMongo(cfg: Row): void {
  if (!databaseOf({ ...cfg, dsn: cfg.dsn ? String(cfg.dsn) : '' })) {
    throw new BadRequestException("Database name must be provided or included in the dsn or as an 'option' attribute.");
  }
}

/** Clientes por servicio; se cierran al editar o borrar el servicio. */
const clients = new Map<string, { sig: string; client: MongoClient }>();

export function purgeMongo(name?: string): void {
  for (const [k, v] of [...clients]) {
    if (!name || k === name.toLowerCase() || k === `gridfs:${name.toLowerCase()}`) { clients.delete(k); void v.client.close().catch(() => undefined); }
  }
}

/** Base de datos de MongoDB para un servicio, con el cliente compartido por nombre de servicio. */
export function mongoDatabase(service: string, cfg: Row) {
  const database = databaseOf(cfg);
  if (!database) throw new InternalServerErrorException('No MongoDb database selected in configuration.');
  const { uri, options } = connectionUri(cfg);
  const key = service.toLowerCase();
  const sig = JSON.stringify([uri, options]);
  let entry = clients.get(key);
  if (!entry || entry.sig !== sig) {
    if (entry) void entry.client.close().catch(() => undefined);
    entry = { sig, client: new MongoClient(uri, options) };
    clients.set(key, entry);
  }
  return entry.client.db(database);
}

function connectionUri(cfg: Row): { uri: string; options: Row } {
  const options: Row = {};
  const opts = isPlainObject(cfg.options) ? { ...cfg.options } : {};
  let dsn = String(cfg.dsn ?? '');
  if (dsn) {
    if (!/^mongodb(\+srv)?:\/\//i.test(dsn)) dsn = `mongodb://${dsn}`;
  } else {
    let host = String(cfg.host ?? 'localhost');
    if (!host.includes(':') && cfg.port) host = `${host}:${String(cfg.port)}`;
    const authDb = !phpEmpty(opts.database) ? `/${String(opts.database)}` : '';
    dsn = `mongodb://${host}${authDb}`;
  }
  if (!phpEmpty(cfg.username)) options.auth = { username: String(cfg.username), password: String(cfg.password ?? '') };
  for (const [k, v] of Object.entries(opts)) {
    if (['db', 'database'].includes(k)) continue;
    if (k === 'username' || k === 'password') {
      options.auth = { ...(options.auth as Row ?? {}), [k]: String(v) };
      continue;
    }
    options[k] = v === 'true' ? true : v === 'false' ? false : isNumeric(v) ? Number(v) : v;
  }
  options.serverSelectionTimeoutMS ??= Number(process.env.MONGODB_TIMEOUT_MS ?? 10000);
  return { uri: dsn, options };
}

export class MongoDbService extends NoSqlService {
  static spec = MONGO_SPEC;
  protected tableResource() { return MongoTable as never; }

  async db(ctx: HandlerContext) {
    return mongoDatabase(this.info.name, await this.config(ctx));
  }

  async collection(ctx: HandlerContext, name: string): Promise<Collection<Document>> {
    return (await this.db(ctx)).collection(name);
  }

  async tableNames(ctx: HandlerContext): Promise<string[]> {
    const list = await (await this.db(ctx)).listCollections({}, { nameOnly: true }).toArray();
    return list.map((c) => c.name).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  }

  async tableFields(): Promise<NoSqlField[]> {
    return [{ name: ID, db_type: 'string', type: null, is_primary_key: true, auto_increment: true, allow_null: true }];
  }

  async createTable(ctx: HandlerContext, name: string): Promise<void> {
    await (await this.db(ctx)).createCollection(name);
  }

  async dropTable(ctx: HandlerContext, name: string): Promise<void> {
    await (await this.collection(ctx, name)).drop();
  }
}

// ---------------------------------------------------------------- conversiones

/** idToMongoId: un texto de 24 hexadecimales es un ObjectId; {"$id"} y {"$oid"} también. */
export function idToMongoId(value0: unknown): unknown {
  let value = value0;
  if (isPlainObject(value)) {
    if ('$id' in value) value = value.$id;
    else if ('$oid' in value) value = value.$oid;
  }
  if (typeof value === 'string') {
    let quoted = false;
    const t = value.replace(/^['"]+|['"]+$/g, '');
    if (t !== value) { value = t; quoted = true; }
    const s = value as string;
    if (s.length === 24 && /^[0-9a-fA-F]{24}$/.test(s)) return new ObjectId(s);
    if (quoted) return `'${s}'`;
  }
  return value;
}

/** toMongoObjects: _id, {"$date"}, {"$id"} y {"$oid"} a tipos de MongoDB (solo un nivel, como DF). */
export function toMongoObjects(record: unknown): unknown {
  if (!isPlainObject(record) && !Array.isArray(record)) return record;
  const out: Row | unknown[] = Array.isArray(record) ? [...record] : { ...record };
  for (const [key, data] of Object.entries(out)) {
    if (data instanceof ObjectId || data instanceof Date) continue;
    if (typeof data === 'string' && key === ID) (out as Row)[key] = idToMongoId(data);
    else if ((isPlainObject(data) || Array.isArray(data)) && Object.keys(data).length === 1) {
      const d = data as Row;
      if ('$date' in d) {
        const temp = d.$date;
        if (phpEmpty(temp)) (out as Row)[key] = new Date(Math.floor(Date.now() / 1000) * 1000);
        else if (typeof temp === 'string') { const t = Date.parse(temp); (out as Row)[key] = new Date(Number.isNaN(t) ? 0 : Math.floor(t / 1000) * 1000); }
        else if (typeof temp === 'number') (out as Row)[key] = new Date(temp * 1000);
      } else if (d.$id !== undefined && d.$id !== null) (out as Row)[key] = idToMongoId(d.$id);
      else if (d.$oid !== undefined && d.$oid !== null) (out as Row)[key] = idToMongoId(d.$oid);
      else (out as Row)[key] = toMongoObjects(d);
    }
  }
  return out;
}

/** date('c') de PHP en UTC. */
function phpDateC(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, '+00:00');
}

/** Valores de BSON anidados al JSON que entrega DF. */
function plainValue(v: unknown): unknown {
  if (v instanceof ObjectId) return v.toHexString();
  if (v instanceof Long) return v.toNumber();
  if (v instanceof Double || v instanceof Int32) return v.valueOf();
  if (v instanceof Decimal128) return v.toString();
  if (Array.isArray(v)) return v.map(plainValue);
  if (isPlainObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plainValue(x)]));
  return v;
}

/** fromMongoObjects: ObjectId a texto, fechas a {"$date": ...}, binarios a su contenido. */
export function fromMongoObjects(record: Row | null | undefined): Row {
  if (!record) return {};
  const out: Row = {};
  for (const [k, data] of Object.entries(record)) {
    if (data instanceof ObjectId) out[k] = data.toHexString();
    else if (data instanceof Timestamp) out[k] = `[${data.t}:${data.i}]`;
    else if (data instanceof Date) out[k] = { $date: phpDateC(data) };
    else if (data instanceof Binary) out[k] = Buffer.from(data.buffer).toString('utf8');
    else out[k] = plainValue(data);
  }
  return out;
}

function mongoIdToId(v: unknown): unknown { return v instanceof ObjectId ? v.toHexString() : v; }

/** Errores del driver como los muestra DF: código del servidor y mensaje, sin context. */
function driverError(e: unknown): Error {
  if (e instanceof RestException) return e;
  const err = e as { code?: unknown; message?: string };
  const code = typeof err.code === 'number' && err.code ? err.code : 500;
  const ex = new PlainException(err.message ?? String(e), code, 500);
  (ex as unknown as { code: unknown }).code = code;
  return ex;
}

// ---------------------------------------------------------------- filtros

const LOGICAL = ['&&', 'AND', '||', 'OR', 'NOR', 'XOR', 'NOT'];
const PARSING_ORDER = ['>=', '<=', '!=', '=', '<>', '>', '<', 'GTE', 'LTE', 'NE', 'EQ', 'GT', 'LT', 'NOT IN', 'IN', 'ALL', 'LIKE', 'STARTS WITH', 'ENDS WITH', 'CONTAINS', 'IS NULL', 'IS NOT NULL'];
const NO_VALUE = new Set(['IS NULL', 'IS NOT NULL', 'DOES EXIST', 'DOES NOT EXIST']);
const VALUE_LIST = new Set(['IN', 'NOT IN', 'ALL']);

function localize(op: string): string {
  switch (op) {
    case '&&': case 'AND': return '$and';
    case '||': case 'OR': return '$or';
    case 'NOR': return '$nor';
    case 'NOT': return '$not';
    case 'EQ': case '=': return '$eq';
    case 'NE': case '!=': case '<>': return '$ne';
    case 'GT': case '>': return '$gt';
    case 'GTE': case '>=': return '$gte';
    case 'LT': case '<': return '$lt';
    case 'LTE': case '<=': return '$lte';
    case 'IN': return '$in';
    case 'NOT IN': return '$nin';
    default: return op;
  }
}

function padOperator(op: string): string {
  if (/^[A-Za-z]+$/.test(op)) return NO_VALUE.has(op) ? ` ${op}` : ` ${op} `;
  return op;
}

function ipos(haystack: string, needle: string): number { return haystack.toLowerCase().indexOf(needle.toLowerCase()); }

function determineValue(value0: unknown, field: string | null, params: Row): unknown {
  let value = value0;
  if (typeof value === 'string' && value !== '' && value[0] === ':' && value in params) value = params[value];
  if (field === ID) value = idToMongoId(value);
  if (typeof value === 'string') {
    const t = value.replace(/^['"]+|['"]+$/g, '');
    if (t !== value) return t;
    if (isNumeric(value)) return Number.isInteger(Number(value)) && String(Number.parseInt(value, 10)) === value.trim() ? Number.parseInt(value, 10) : Number(value);
    if (value.toLowerCase() === 'true') return true;
    if (value.toLowerCase() === 'false') return false;
  }
  return value;
}

function escapeRegex(s: string): string { return s; }

/** buildFilterArray de df-mongodb. */
export function buildFilterArray(filter: unknown, params: Row = {}): Row | string {
  if (phpEmpty(filter)) return {};
  if (isPlainObject(filter) || Array.isArray(filter)) return toMongoObjects(filter) as Row;
  let f = String(filter);
  for (const op of LOGICAL) {
    if (op === 'NOT') {
      if (f.toUpperCase().startsWith('NOT(')) return { $not: buildFilterArray(f.slice(3).trim(), params) };
      continue;
    }
    for (const padded of [`) ${op} (`, `)${op}(`]) {
      const pos = ipos(f, padded);
      if (pos >= 0) {
        const left = buildFilterArray(f.slice(0, pos).trim(), params);
        const right = buildFilterArray(f.slice(pos + padded.length).trim(), params);
        return { [localize(op)]: [left, right] };
      }
    }
  }
  f = f.replace(/^[()]+|[()]+$/g, '').trim();
  for (const op of PARSING_ORDER) {
    const padded = padOperator(op);
    const pos = ipos(f, padded);
    if (pos < 0) continue;
    let field = f.slice(0, pos).trim();
    let negate = false;
    if (field.includes(' ')) {
      const parts = field.split(' ');
      if (parts.length > 2 || parts[1].toUpperCase() !== 'NOT') throw new BadRequestException('Invalid or unparsable field in filter request.');
      field = parts[0];
      negate = true;
    }
    let value: unknown = f.slice(pos + padded.length).trim();
    if (VALUE_LIST.has(op)) {
      value = String(value).replace(/^[()[\]]+|[()[\]]+$/g, '').split(',').map((each) => determineValue(each, field, params));
    } else if (NO_VALUE.has(op)) {
      switch (op) {
        case 'IS NULL': return { [field]: null };
        case 'IS NOT NULL': return { [field]: { $ne: null } };
        case 'DOES EXIST': return { [field]: { $exists: true } };
        case 'DOES NOT EXIST': return { [field]: { $exists: false } };
      }
    } else {
      value = determineValue(value, field, params);
      if (localize(op) === '$eq') return negate ? { [field]: { $ne: value } } : { [field]: value };
      const s = String(value);
      if (op === 'LIKE') {
        let v = s;
        if (v.endsWith('%')) v = v.startsWith('%') ? v.replace(/^%+|%+$/g, '') : `^${v.replace(/%+$/, '')}`;
        else if (v.startsWith('%')) v = `${v.replace(/^%+|%+$/g, '')}$`;
        return { [field]: new RegExp(escapeRegex(v)) };
      }
      if (op === 'CONTAINS') return { [field]: new RegExp(s) };
      if (op === 'STARTS WITH') return { [field]: new RegExp(`^${s}`) };
      if (op === 'ENDS WITH') return { [field]: new RegExp(`${s}$`) };
    }
    if (negate) value = { $not: value };
    return { [field]: { [localize(op)]: value } };
  }
  return f;
}

function buildCriteria(filter: unknown, params: Row, session: HandlerContext['session']): Filter<Document> {
  let f = filter;
  const p = toMongoObjects(interpretRecordValues(params, session)) as Row;
  if (typeof f === 'string') {
    f = session.replaceLookups(f);
    try { const t = JSON.parse(f as string) as unknown; if (t !== null && typeof t === 'object') f = t; } catch { /* filtro DF */ }
  }
  const crit = buildFilterArray(f, p);
  if (typeof crit === 'string') throw new InternalServerErrorException(`Failed to parse filter: ${crit}`);
  return crit as Filter<Document>;
}

function buildSort(order: unknown): Record<string, 1 | -1> | null {
  if (phpEmpty(order)) return null;
  const out: Record<string, 1 | -1> = {};
  for (const combo of splitComma(order)) {
    const parts = combo.trim().split(' ').map((x) => x.trim()).filter(Boolean);
    let dir: 1 | -1 = 1;
    if (parts.length === 2 && ['-1', 'desc', 'DESC', 'dsc', 'DSC'].includes(parts[1])) dir = -1;
    if (parts.length >= 1 && parts.length <= 2 && parts[0]) out[parts[0]] = dir;
  }
  return out;
}

function buildProjection(include: unknown = '*'): Record<string, 1> | undefined {
  if (include === '*') return undefined;
  let inc = phpEmpty(include) ? [ID] : splitComma(include);
  if (!inc.includes(ID)) inc = [...inc, ID];
  return Object.fromEntries(inc.map((k) => [k, 1 as const]));
}

function hasModifier(record: unknown): boolean {
  return isPlainObject(record) && Object.keys(record).some((k) => k.startsWith('$'));
}

// ---------------------------------------------------------------- _table

export class MongoTable extends NoSqlTableResource {
  private coll!: Collection<Document>;
  protected get mongo(): MongoDbService { return this.service as unknown as MongoDbService; }

  private async select(table: string): Promise<Collection<Document>> { return this.mongo.collection(this.ctx, table); }

  protected async getIdsInfo(_table: string, _fields: string[] | null, types: string[] | null): Promise<IdInfo[]> {
    const type = types?.[0] || 'string';
    return [{ name: ID, type, required: false }];
  }

  protected parseRecord(record: Row, forUpdate = false): Row {
    if (this.action === 'PATCH' && hasModifier(record)) return interpretRecordValues(record, this.ctx.session);
    void forUpdate;
    return toMongoObjects(interpretRecordValues(record, this.ctx.session)) as Row;
  }

  protected async initTransaction(table: string, idFields: string[] | null, idTypes: string[] | null, requireIds = true): Promise<string[] | null> {
    this.coll = await this.select(table);
    return super.initTransaction(table, [ID], idTypes, requireIds).then(() => { void idFields; return [ID]; });
  }

  private criteria(filter: unknown, params: Row = {}): Filter<Document> { return buildCriteria(filter, params, this.ctx.session); }

  async runQuery(table: string, criteria: Filter<Document>, extras: Extras): Promise<RecordSet | number> {
    const coll = await this.select(table);
    const fields = extras[ApiOptions.FIELDS];
    let limit = Number.parseInt(String(extras[ApiOptions.LIMIT] ?? 0), 10) || 0;
    const offset = Number.parseInt(String(extras[ApiOptions.OFFSET] ?? 0), 10) || 0;
    const sort = buildSort(extras[ApiOptions.ORDER]);
    const countOnly = optBool(extras, ApiOptions.COUNT_ONLY);
    const includeCount = optBool(extras, ApiOptions.INCLUDE_COUNT);
    const max = this.maxRecords();
    let needLimit = false;
    if (limit < 1 || limit > max) { limit = max; needLimit = true; }
    const count = countOnly || includeCount || needLimit ? await coll.countDocuments(criteria) : 0;
    if (countOnly) return count;
    let cur = coll.find(criteria, { projection: buildProjection(fields) });
    if (offset) cur = cur.skip(offset);
    if (sort && Object.keys(sort).length) cur = cur.sort(sort);
    cur = cur.limit(limit);
    const rows = (await cur.toArray()).map((r) => fromMongoObjects(r as Row));
    const meta: Row = {};
    if (includeCount || needLimit) {
      if (includeCount || count > max) meta.count = count;
      if (count - offset > limit) meta.next = offset + limit;
    }
    return Object.keys(meta).length ? { rows, meta } : { rows };
  }

  async retrieveRecordsByFilter(table: string, filter: unknown, params: Row, extras: Extras): Promise<RecordSet | number> {
    const criteria = this.criteria(filter, params);
    try {
      return await this.runQuery(table, criteria, extras);
    } catch (e) {
      throw new InternalServerErrorException(`Failed to filter records from '${table}'.\n${(e as Error).message}`);
    }
  }

  private parsedOrFail(record: Row): Row {
    const rec = { ...record };
    removeIds(rec, [ID]);
    const parsed = this.parseRecord(rec, true);
    if (phpEmpty(parsed)) throw new BadRequestException(`No valid fields found in request: ${printR(record)}`);
    return parsed;
  }

  async updateRecordsByFilter(table: string, record: unknown, filter: unknown, params: Row, extras: Extras): Promise<RecordSet | unknown[]> {
    if (!isPlainObject(record) || phpEmpty(record)) throw new BadRequestException('There are no fields in the record.');
    const coll = await this.select(table);
    const parsed = this.parsedOrFail(record);
    const criteria = this.criteria(filter, params);
    try {
      if (!hasModifier(parsed)) throw new Error('First key in $update argument is not an update operator');
      const r = await coll.updateMany(criteria, parsed);
      if (r.matchedCount > 0) return (await this.runQuery(table, criteria, extras)) as RecordSet;
      return [];
    } catch (e) {
      throw new InternalServerErrorException(`Failed to update records in '${table}'.\n${(e as Error).message}`);
    }
  }

  async patchRecordsByFilter(table: string, record: unknown, filter: unknown, params: Row, extras: Extras): Promise<RecordSet | unknown[]> {
    if (!isPlainObject(record) || phpEmpty(record)) throw new BadRequestException('There are no fields in the record.');
    const coll = await this.select(table);
    let parsed: Row;
    if (!hasModifier(record)) parsed = { $set: this.parsedOrFail(record) };
    else {
      parsed = { ...record };
      removeIds(parsed, [ID]);
      if (phpEmpty(parsed)) throw new BadRequestException(`No valid fields found in request: ${printR(record)}`);
    }
    const criteria = this.criteria(filter, params);
    try {
      const r = await coll.updateMany(criteria, parsed);
      if (r.matchedCount > 0) return (await this.runQuery(table, criteria, extras)) as RecordSet;
      return [];
    } catch (e) {
      throw new InternalServerErrorException(`Failed to update records in '${table}'.\n${(e as Error).message}`);
    }
  }

  async truncateTable(table: string): Promise<unknown> {
    const coll = await this.select(table);
    try {
      await coll.deleteMany({});
      return { success: true };
    } catch (e) {
      throw new InternalServerErrorException(`Failed to delete records from '${table}'.\n${(e as Error).message}`);
    }
  }

  async deleteRecordsByFilter(table: string, filter: unknown, params: Row, extras: Extras): Promise<RecordSet | unknown[]> {
    if (phpEmpty(filter)) throw new BadRequestException('Filter for delete request can not be empty.');
    const coll = await this.select(table);
    const criteria = this.criteria(filter, params);
    try {
      const data = await this.runQuery(table, criteria, extras);
      await coll.deleteMany(criteria);
      return data as RecordSet;
    } catch (e) {
      throw new InternalServerErrorException(`Failed to delete records from '${table}'.\n${(e as Error).message}`);
    }
  }

  private idCriteria(id: unknown): Filter<Document> { return { [ID]: idToMongoId(id) } as Filter<Document>; }

  protected async addToTransaction(record: Row | null, id: unknown, extras: Extras, rollback: boolean, cont: boolean, single: boolean): Promise<unknown> {
    const fields = extras[ApiOptions.FIELDS];
    const requireMore = !!extras.require_more;
    try {
      switch (this.action) {
        case 'POST': {
          const parsed = this.parseRecord(record ?? {});
          if (phpEmpty(parsed)) throw new BadRequestException('No valid fields were found in record.');
          if (!cont && !rollback && !single) return this.queue(parsed, id);
          const r = await this.coll.insertOne(parsed);
          const newId = r.insertedId;
          let out: Row;
          if (requireMore) {
            parsed[ID] = newId;
            out = fromMongoObjects(cleanRecord(parsed, fields, ID));
          } else out = { [ID]: mongoIdToId(newId) };
          if (rollback) this.addToRollback(newId);
          return out;
        }
        case 'PUT':
        case 'PATCH': {
          const patch = this.action === 'PATCH';
          let updates = extras.updates as Row | undefined;
          let parsed: Row;
          if (updates && !phpEmpty(updates)) { parsed = this.parseRecord(updates, true); updates = parsed; }
          else parsed = this.parseRecord(record ?? {}, true);
          if (phpEmpty(parsed)) throw new BadRequestException('No valid fields were found in record.');
          const upsert = !patch && this.mongo.upsertAllowed;
          if (!cont && !rollback && !single && updates && !phpEmpty(updates) && (patch || !upsert)) return this.queue(null, idToMongoId(id));
          if (!updates || phpEmpty(updates)) {
            removeIds(parsed, [ID]);
            updates = parsed;
          }
          const doc = patch ? { $set: updates } : updates;
          const criteria = this.idCriteria(id);
          if (requireMore || rollback) {
            const opts: Row = patch ? {} : { upsert };
            if (!rollback) { opts.projection = buildProjection(fields); opts.returnDocument = 'after'; }
            const result = patch
              ? await this.coll.findOneAndUpdate(criteria, doc, opts)
              : await this.coll.findOneAndReplace(criteria, doc, opts);
            if (!result) throw new NotFoundException(`Record with id '${String(id)}' not found.`);
            if (rollback) {
              this.addToRollback(result);
              if (requireMore) {
                const again = await this.coll.findOne(criteria, { projection: buildProjection(fields) });
                return fromMongoObjects(cleanRecord(again as Row, fields, ID));
              }
              return { [ID]: id };
            }
            return fromMongoObjects(result as Row);
          }
          const r = patch ? await this.coll.updateOne(criteria, doc) : await this.coll.replaceOne(criteria, doc, { upsert });
          if (r.matchedCount < 1) throw new NotFoundException(`Record with id '${String(id)}' not found.`);
          return { [ID]: id };
        }
        case 'DELETE': {
          if (!cont && !rollback && !single) return this.queue(null, idToMongoId(id));
          const criteria = this.idCriteria(id);
          if (requireMore || rollback) {
            const result = await this.coll.findOneAndDelete(criteria, rollback ? {} : { projection: buildProjection(fields) });
            if (!result) throw new NotFoundException(`Record with id '${String(id)}' not found.`);
            if (rollback) {
              this.addToRollback(result);
              return fromMongoObjects(cleanRecord(result as Row, fields, ID));
            }
            return fromMongoObjects(result as Row);
          }
          const r = await this.coll.deleteOne(criteria);
          if (r.deletedCount < 1) throw new NotFoundException(`Record with id '${String(id)}' not found.`);
          return { [ID]: id };
        }
        case 'GET': {
          if (cont && !single) return this.queue(null, idToMongoId(id));
          const result = await this.coll.findOne(this.idCriteria(id), { projection: buildProjection(fields) });
          if (!result) throw new NotFoundException(`Record with id '${String(id)}' not found.`);
          return fromMongoObjects(result as Row);
        }
      }
    } catch (e) {
      throw driverError(e);
    }
    return null;
  }

  private async findByIds(ids: unknown[], extras: Extras): Promise<unknown[]> {
    const rs = await this.runQuery(this.coll.collectionName, { [ID]: { $in: ids } } as Filter<Document>, extras);
    const rows = typeof rs === 'number' ? [] : rs.rows;
    return this.matchByIds(ids.map(mongoIdToId), rows, ID);
  }

  protected async commitTransaction(extras: Extras): Promise<unknown[] | null> {
    if (!this.batchRecords.length && !this.batchIds.length) return null;
    const updates = extras.updates as Row | undefined;
    const requireMore = !!extras.require_more;
    let out: unknown[] = [];
    try {
      switch (this.action) {
        case 'POST': {
          const r = await this.coll.insertMany(this.batchRecords, { ordered: false });
          this.batchIds = Object.keys(r.insertedIds).sort((a, b) => Number(a) - Number(b)).map((k) => r.insertedIds[Number(k)]);
          out = requireMore ? await this.findByIds(this.batchIds, extras) : this.idsAsRecords(this.batchIds.map(mongoIdToId), [ID]);
          break;
        }
        case 'PUT':
        case 'PATCH': {
          if (!updates || phpEmpty(updates)) throw new BadRequestException(`Batch operation not supported for ${this.action === 'PUT' ? 'update' : 'patch'} by records.`);
          const parsed = this.parseRecord(updates, true);
          const doc = this.action === 'PATCH' ? { $set: parsed } : parsed;
          if (this.action === 'PUT' && !hasModifier(doc)) throw new PlainException('First key in $update argument is not an update operator', 500);
          const r = await this.coll.updateMany({ [ID]: { $in: this.batchIds } } as Filter<Document>, doc);
          if (r.matchedCount === 0) throw new NotFoundException('No records were found using the given identifiers.');
          if (this.batchIds.length !== r.matchedCount) throw new BadRequestException('Batch Error: Not all requested records could be deleted.');
          out = requireMore ? await this.findByIds(this.batchIds, extras) : this.idsAsRecords(this.batchIds.map(mongoIdToId), [ID]);
          break;
        }
        case 'DELETE': {
          out = requireMore ? await this.findByIds(this.batchIds, extras) : this.idsAsRecords(this.batchIds.map(mongoIdToId), [ID]);
          const r = await this.coll.deleteMany({ [ID]: { $in: this.batchIds } } as Filter<Document>);
          if (r.deletedCount === 0) throw new NotFoundException('No records were found using the given identifiers.');
          if (this.batchIds.length !== r.deletedCount) throw new BadRequestException('Batch Error: Not all requested records could be deleted.');
          break;
        }
        case 'GET':
          out = await this.findByIds(this.batchIds, extras);
          break;
      }
    } catch (e) {
      throw driverError(e);
    }
    this.batchIds = [];
    this.batchRecords = [];
    return out;
  }

  protected async rollbackTransaction(): Promise<void> {
    if (!this.rollbackRecords.length) return;
    switch (this.action) {
      case 'POST':
        await this.coll.deleteMany({ [ID]: { $in: this.rollbackRecords } } as Filter<Document>);
        break;
      case 'PUT':
      case 'PATCH':
        for (const r of this.rollbackRecords as Row[]) await this.coll.replaceOne({ [ID]: r[ID] } as Filter<Document>, r, { upsert: true });
        break;
      case 'DELETE':
        for (const r of this.rollbackRecords as Row[]) await this.coll.insertOne(r);
        break;
    }
    this.rollbackRecords = [];
  }
}

export const MONGO_TYPE = noSqlServiceType('mongodb', MONGO_SPEC, (info: ServiceInfo) => new MongoDbService(info), validateMongo);
export type { BaseRestService };
