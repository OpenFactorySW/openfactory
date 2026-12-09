import {
  AzureNamedKeyCredential, RestError, TableClient, TableServiceClient,
  type TableEntity, type TableEntityResult, type TransactionAction,
} from '@azure/data-tables';
import {
  ApiOptions, BadRequestException, InternalServerErrorException, NotFoundException, RestException, ValidationException,
  type HandlerContext, type Row, type ServiceInfo,
} from '@openfactory/core';
import type { ConfigTableSpec } from '@openfactory/system';
import { NoSqlService, noSqlServiceType, type NoSqlField } from '../base/service.ts';
import { NoSqlTableResource, type Extras, type IdInfo } from '../base/table.ts';
import { interpretRecordValues, isPlainObject, phpEmpty, splitComma, type RecordSet } from '../base/util.ts';

/**
 * Servicio azure_table (df-azure, Apache-2.0) escrito sobre @azure/data-tables.
 * Cada registro se identifica por PartitionKey + RowKey; los filtros DF se traducen a OData
 * con el mismo reemplazo textual de operadores que DreamFactory.
 *
 * Diferencias a propósito con DreamFactory 2.14:
 * - El rollback de operaciones sin lote deshace de verdad (en DreamFactory la condición está invertida y no hace nada).
 * - Los lotes de POST/PUT con rollback y PartitionKey devuelven los registros (DreamFactory falla al convertirlos).
 * - PATCH con rollback lee el registro con (PartitionKey, RowKey) en el orden correcto.
 * Sin contraste contra DreamFactory: su SDK de PHP usa AtomPub, que el emulador Azurite ya no acepta.
 */

export const AZURE_SPEC: ConfigTableSpec = {
  table: 'azure_config',
  fields: ['account_name', 'account_key', 'protocol'],
  encrypted: ['account_name', 'account_key'], masked: ['account_key'],
};

const PARTITION_KEY = 'PartitionKey';
const ROW_KEY = 'RowKey';

function validateAzure(cfg: Row): void {
  const errors: Record<string, string[]> = {};
  if (phpEmpty(cfg.account_name)) errors.account_name = ['The account name field is required.'];
  if (phpEmpty(cfg.account_key)) errors.account_key = ['The account key field is required.'];
  if (phpEmpty(cfg.protocol)) errors.protocol = ['The protocol field is required.'];
  if (Object.keys(errors).length) throw new ValidationException(errors);
}

/** DateTime de PHP serializado a JSON (así devuelve DreamFactory el Timestamp). */
function phpDate(d: Date | string): Row {
  const iso = d instanceof Date ? d.toISOString() : String(d);
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d+))?/.exec(iso);
  if (!m) return { date: iso, timezone_type: 3, timezone: 'UTC' };
  return { date: `${m[1]} ${m[2]}.${(m[3] ?? '').padEnd(6, '0').slice(0, 6)}`, timezone_type: 3, timezone: 'UTC' };
}

function fromValue(v: unknown): unknown {
  if (typeof v === 'bigint') return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString();
  if (v instanceof Date) return phpDate(v);
  if (v instanceof Uint8Array) return Buffer.from(v).toString('base64');
  if (isPlainObject(v) && 'type' in v && 'value' in v) {
    if (v.type === 'Int64') { const n = Number(v.value); return Number.isSafeInteger(n) ? n : String(v.value); }
    if (v.type === 'DateTime') return phpDate(String(v.value));
    return v.value;
  }
  return v;
}

/** Entidad del SDK a registro con los nombres de DreamFactory (PartitionKey, RowKey, Timestamp). */
function entityToRow(e: TableEntityResult<Row> | Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(e)) {
    if (k === 'etag' || k.endsWith('@odata.type') || k.startsWith('odata.')) continue;
    if (k === 'partitionKey') out[PARTITION_KEY] = v;
    else if (k === 'rowKey') out[ROW_KEY] = v;
    else if (k === 'timestamp') out.Timestamp = typeof v === 'string' ? phpDate(v) : fromValue(v);
    else out[k] = fromValue(v);
  }
  return out;
}

/** parseRecordToEntity: tipos Edm según el tipo del valor. */
function rowToEntity(record: Row): TableEntity<Row> {
  const e: Row = { partitionKey: '', rowKey: '' };
  for (const [k, v] of Object.entries(record)) {
    if (k === PARTITION_KEY) { e.partitionKey = v === null || v === undefined ? '' : String(v); continue; }
    if (k === ROW_KEY) { e.rowKey = v === null || v === undefined ? '' : String(v); continue; }
    if (k === 'Timestamp') continue;
    if (typeof v === 'boolean' || typeof v === 'string' || v === null || v === undefined) e[k] = v;
    else if (typeof v === 'number') {
      if (Number.isInteger(v)) e[k] = v > 2147483647 ? { value: String(v), type: 'Int64' } : { value: String(v), type: 'Int32' };
      else e[k] = { value: String(v), type: 'Double' };
    } else e[k] = JSON.stringify(v);
  }
  return e as TableEntity<Row>;
}

/** Proyección de parseEntityToRecord: vacío = solo claves, '*' = todo, lista = esos campos. */
function project(row: Row, include: unknown): Row {
  if (phpEmpty(include)) return { [PARTITION_KEY]: row[PARTITION_KEY], [ROW_KEY]: row[ROW_KEY] };
  if (include === '*') return row;
  const out: Row = {};
  for (const f of Array.isArray(include) ? (include as string[]) : splitComma(include)) out[f] = row[f] ?? null;
  return out;
}

/** Mensaje legible de un error del servicio (odata.error.message.value, primera línea). */
function azureMessage(e: RestError): string {
  try {
    const body = JSON.parse(e.message) as { 'odata.error'?: { message?: { value?: string } } };
    const v = body['odata.error']?.message?.value;
    if (v) return v.split('\n')[0];
  } catch { /* no es JSON */ }
  return e.message.split('\n')[0];
}

function restError(e: unknown): Error {
  if (e instanceof RestException) return e;
  if (e instanceof RestError) {
    const status = e.statusCode ?? 500;
    if (status === 404) return new NotFoundException(azureMessage(e));
    return new RestException(azureMessage(e), status >= 400 && status < 600 ? status : 500);
  }
  return e as Error;
}

/** parseFilter de df-azure: reemplazo textual de operadores a OData. */
export function azureFilter(filter: string, params: Row = {}): string {
  if (!filter) return '';
  const ireplace = (s: string, search: string[], replace: string[]): string => {
    let out = s;
    search.forEach((needle, i) => {
      const re = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      out = out.replace(re, replace[i]);
    });
    return out;
  };
  let f = ireplace(` ${filter}`, [' || ', ' && ', ' OR ', ' AND ', ' NOR ', ' NOT '], [' or ', ' and ', ' or ', ' and ', ' nor ', ' not ']).trim();
  f = ireplace(f,
    ['!=', '>=', '<=', '>', '<', '=', ' EQ ', ' NE ', ' LT ', ' LTE ', ' LE ', ' GT ', ' GTE', ' GE '],
    [' ne ', ' ge ', ' le ', ' gt ', ' lt ', ' eq ', ' eq ', ' ne ', ' lt ', ' le ', ' le ', ' gt ', ' ge ', ' ge ']).trim();
  for (const [name, value] of Object.entries(params)) f = f.split(name).join(String(value));
  return f;
}

/** buildIdsFilter: grupos de 14 RowKey (más la PartitionKey) por consulta. */
function idsFilters(ids: unknown[], partitionKey: string | null): string[] {
  const out: string[] = [];
  const wrap = (f: string) => (partitionKey ? `${PARTITION_KEY} eq '${partitionKey}' and ( ${f} )` : f);
  for (let i = 0; i < ids.length; i += 14) {
    const part = ids.slice(i, i + 14).map((id) => `${ROW_KEY} eq '${isPlainObject(id) ? String(id[ROW_KEY]) : String(id)}'`).join(' or ');
    out.push(wrap(part));
  }
  return out;
}

export class AzureTableService extends NoSqlService {
  static spec = AZURE_SPEC;
  protected tableResource() { return AzureTable as never; }
  private cache: { sig: string; url: string; cred: AzureNamedKeyCredential } | null = null;

  private async conn(ctx: HandlerContext): Promise<{ url: string; cred: AzureNamedKeyCredential }> {
    const cfg = await this.config(ctx);
    const name = String(cfg.account_name ?? '');
    const key = String(cfg.account_key ?? '');
    if (!name) throw new InternalServerErrorException('Windows Azure Table Service Exception:\nWindowsAzure account name can not be empty.');
    if (!key) throw new InternalServerErrorException('Windows Azure Table Service Exception:\nWindowsAzure account key can not be empty.');
    const protocol = String(cfg.protocol || 'https');
    const url = String(cfg.endpoint || process.env.AZURE_TABLE_ENDPOINT || `${protocol}://${name}.table.core.windows.net`).replace(/\/$/, '');
    const sig = JSON.stringify([name, key, url]);
    if (!this.cache || this.cache.sig !== sig) this.cache = { sig, url, cred: new AzureNamedKeyCredential(name, key) };
    return this.cache;
  }

  async serviceClient(ctx: HandlerContext): Promise<TableServiceClient> {
    const { url, cred } = await this.conn(ctx);
    return new TableServiceClient(url, cred, { allowInsecureConnection: url.startsWith('http:') });
  }

  async tableClient(ctx: HandlerContext, table: string): Promise<TableClient> {
    const { url, cred } = await this.conn(ctx);
    return new TableClient(url, table, cred, { allowInsecureConnection: url.startsWith('http:') });
  }

  async tableNames(ctx: HandlerContext): Promise<string[]> {
    const client = await this.serviceClient(ctx);
    const out: string[] = [];
    try {
      for await (const t of client.listTables()) if (t.name) out.push(t.name);
    } catch (e) { throw restError(e); }
    return out;
  }

  async tableFields(_ctx: HandlerContext, _table: string): Promise<NoSqlField[]> {
    return [PARTITION_KEY, ROW_KEY].map((name) => ({
      name, db_type: 'string', type: 'string', is_primary_key: true, auto_increment: true, allow_null: true,
    }));
  }

  async createTable(ctx: HandlerContext, name: string): Promise<void> {
    if (!name) throw new InternalServerErrorException('No valid name exist in the received table schema.');
    try { await (await this.serviceClient(ctx)).createTable(name); } catch (e) { throw restError(e); }
  }

  async dropTable(ctx: HandlerContext, name: string): Promise<void> {
    try { await (await this.serviceClient(ctx)).deleteTable(name); } catch (e) { throw restError(e); }
  }
}

export class AzureTable extends NoSqlTableResource {
  protected get az(): AzureTableService { return this.svc as AzureTableService; }
  private batchOps: TransactionAction[] | null = null;

  private async client(table = this.transactionTable): Promise<TableClient> { return this.az.tableClient(this.ctx, table); }

  protected async getIdsInfo(): Promise<IdInfo[]> {
    return [{ name: PARTITION_KEY, type: 'string', required: true }, { name: ROW_KEY, type: 'string', required: true }];
  }

  protected async initTransaction(table: string, idFields: string[] | null, idTypes: string[] | null, requireIds = true): Promise<string[] | null> {
    this.batchOps = null;
    return super.initTransaction(table, idFields, idTypes, requireIds);
  }

  /** checkForIds de df-azure: un valor suelto es el RowKey; la PartitionKey puede venir como parámetro. */
  protected checkForIds(record: unknown, idsInfo: IdInfo[], extras: Extras | null, onCreate = false): unknown {
    const id: Row = {};
    for (const info of idsInfo) {
      let value: unknown;
      if (isPlainObject(record)) value = record[info.name];
      else if (info.name === ROW_KEY) value = record;
      if (value !== null && value !== undefined) id[info.name] = String(value);
      else if (onCreate && info.required && phpEmpty(extras?.[info.name])) {
        if (!isPlainObject(record) && info.name === ROW_KEY) id[info.name] = record;
        else return false;
      }
    }
    if (Object.keys(id).length) return id;
    return onCreate ? null : false;
  }

  /** Lee entidades (primera página, como el SDK de PHP) con filtro OData, select y top. */
  private async queryEntities(table: string, filter: string, fields: unknown, extras: Extras): Promise<Row[]> {
    const select = !phpEmpty(fields) && fields !== '*' ? (Array.isArray(fields) ? (fields as string[]) : splitComma(fields)) : undefined;
    const limit = Number.parseInt(String(extras[ApiOptions.LIMIT] ?? 0), 10) || 0;
    try {
      const client = await this.client(table);
      const pages = client.listEntities<Row>({ queryOptions: { filter: filter || undefined, select } }).byPage({ maxPageSize: limit > 0 ? limit : 1000 });
      const first = await pages.next();
      return ((first.value ?? []) as Row[]).map((e) => entityToRow(e));
    } catch (e) {
      if (e instanceof RestError) {
        throw new InternalServerErrorException(`Failed to filter items from '${table}' on Windows Azure Tables service.\n${azureMessage(e)}`);
      }
      throw e;
    }
  }

  private criteria(filter: unknown, params: Row, extras: Extras): string {
    const p = interpretRecordValues(params ?? {}, this.ctx.session);
    let f = typeof filter === 'string' ? (this.ctx.session.replaceLookups(filter, false) as string) : '';
    f = azureFilter(f, p);
    const ss = this.ssFilter(extras.ss_filters as Row | undefined);
    if (ss) f = f ? `( ${ss} ) and ( ${f} )` : ss;
    return f;
  }

  private ssFilter(ss: Row | undefined): string {
    const filters = ss?.filters as Row[] | undefined;
    if (!ss || !filters || !filters.length) return '';
    const combiner = String(ss.filter_op ?? 'and');
    if (!['AND', 'OR'].includes(combiner.toUpperCase())) throw new InternalServerErrorException('Invalid server-side filter configuration detected.');
    return filters.map((f) => {
      if (phpEmpty(f.name) || phpEmpty(f.operator)) throw new InternalServerErrorException('Invalid server-side filter configuration detected.');
      return azureFilter(`${String(f.name)} ${String(f.operator)} ${String(f.value ?? '')}`);
    }).join(` ${combiner} `);
  }

  async retrieveRecordsByFilter(table: string, filter: unknown, params: Row, extras: Extras): Promise<RecordSet> {
    const fields = extras[ApiOptions.FIELDS];
    const rows = await this.queryEntities(table, this.criteria(filter, params, extras), fields, extras);
    return { rows };
  }

  private async byFilterOp(table: string, verb: string, record: Row | null, filter: unknown, params: Row, extras: Extras,
    op: (c: TableClient, row: Row) => Promise<unknown>): Promise<unknown[]> {
    const fields = extras[ApiOptions.FIELDS] ?? null;
    try {
      // Se leen las entidades completas para conservar PartitionKey/RowKey aunque fields las excluya.
      const rows = await this.queryEntities(table, this.criteria(filter, params, extras), '*', extras);
      const client = await this.client(table);
      const out: Row[] = [];
      for (const row of rows) {
        const merged = record ? { ...row, ...interpretRecordValues(record, this.ctx.session) } : row;
        await op(client, merged);
        out.push(project(merged, fields));
      }
      return out;
    } catch (e0) {
      const e = restError(e0);
      throw new InternalServerErrorException(`Failed to ${verb} records ${verb === 'delete' ? 'from' : 'in'} '${table}'.\n${(e as Error).message}`);
    }
  }

  async updateRecordsByFilter(table: string, record: unknown, filter: unknown, params: Row, extras: Extras): Promise<unknown[]> {
    if (!isPlainObject(record) || phpEmpty(record)) throw new BadRequestException('There are no fields in the record.');
    return this.byFilterOp(table, 'update', record, filter, params, extras, (c, r) => c.updateEntity(rowToEntity(r), 'Replace'));
  }

  async patchRecordsByFilter(table: string, record: unknown, filter: unknown, params: Row, extras: Extras): Promise<unknown[]> {
    if (!isPlainObject(record) || phpEmpty(record)) throw new BadRequestException('There are no fields in the record.');
    return this.byFilterOp(table, 'patch', record, filter, params, extras, (c, r) => c.updateEntity(rowToEntity(r), 'Merge'));
  }

  async deleteRecordsByFilter(table: string, filter: unknown, params: Row, extras: Extras): Promise<unknown[]> {
    if (phpEmpty(filter)) throw new BadRequestException('Filter for delete request can not be empty.');
    return this.byFilterOp(table, 'delete', null, filter, params, extras, (c, r) => c.deleteEntity(String(r[PARTITION_KEY]), String(r[ROW_KEY])));
  }

  private async getEntity(pk: string, rk: string): Promise<Row> {
    const client = await this.client();
    try { return entityToRow(await client.getEntity<Row>(pk, rk)); } catch (e) { throw restError(e); }
  }

  protected async addToTransaction(record0: Row | null, id0: unknown, extras: Extras, rollback: boolean): Promise<unknown> {
    const fields = extras[ApiOptions.FIELDS] ?? null;
    const requireMore = extras.require_more === true;
    const updates = extras.updates as Row | undefined;
    const partitionKey = phpEmpty(extras[PARTITION_KEY]) ? null : String(extras[PARTITION_KEY]);
    const id: Row = isPlainObject(id0) ? { ...id0 } : { [ROW_KEY]: id0, [PARTITION_KEY]: partitionKey };
    if (partitionKey) id[PARTITION_KEY] = partitionKey;
    let record: Row | null = record0 ? { ...record0 } : null;
    if (updates && !phpEmpty(updates)) {
      record = { ...updates };
      for (const [k, v] of Object.entries(id)) if (!(k in record)) record[k] = v;
    } else if (record && partitionKey) record[PARTITION_KEY] = partitionKey;

    let row: Row;
    if (record && !phpEmpty(record)) {
      const parsed = this.parseRecord(record);
      delete parsed.Timestamp;
      if (phpEmpty(parsed)) throw new BadRequestException('No valid fields were found in record.');
      row = parsed;
    } else row = { ...id };
    const pk = row[PARTITION_KEY] === null || row[PARTITION_KEY] === undefined ? '' : String(row[PARTITION_KEY]);
    const rk = row[ROW_KEY] === null || row[ROW_KEY] === undefined ? '' : String(row[ROW_KEY]);
    if (!pk) throw new BadRequestException('No valid partition key found in request.');
    if (!rk) throw new BadRequestException('No valid row key found in request.');
    const entity = rowToEntity(row);
    const batch = rollback && !!partitionKey;
    const client = await this.client();
    const upsert = this.svc.upsertAllowed;

    try {
      switch (this.action) {
        case 'POST':
          if (batch) { (this.batchOps ??= []).push(['create', entity]); this.batchRecords.push(row); return null; }
          await client.createEntity(entity);
          if (rollback) this.addToRollback({ op: 'delete', pk, rk });
          return project(row, fields);
        case 'PUT':
          if (batch) { (this.batchOps ??= []).push(upsert ? ['upsert', entity, 'Replace'] : ['update', entity, 'Replace']); this.batchRecords.push(row); return null; }
          if (rollback) this.addToRollback({ op: 'restore', row: await this.getEntity(pk, rk) });
          if (upsert) await client.upsertEntity(entity, 'Replace'); else await client.updateEntity(entity, 'Replace');
          return project(row, fields);
        case 'PATCH': {
          if (batch) { (this.batchOps ??= []).push(['update', entity, 'Merge']); this.batchIds.push(rk); return null; }
          let out: Row | null = null;
          if (rollback || requireMore) {
            const old = await this.getEntity(pk, rk);
            if (rollback) this.addToRollback({ op: 'restore', row: old });
            if (requireMore) out = { ...project(old, fields), ...project(row, fields) };
          }
          await client.updateEntity(entity, 'Merge');
          return out ?? project(row, fields);
        }
        case 'DELETE': {
          if (batch) { (this.batchOps ??= []).push(['delete', entity]); this.batchIds.push(rk); return null; }
          let out: Row | null = null;
          if (rollback || requireMore) {
            const old = await this.getEntity(pk, rk);
            if (rollback) this.addToRollback({ op: 'restore', row: old });
            if (requireMore) out = project(old, fields);
          }
          await client.deleteEntity(pk, rk);
          return out ?? project(row, fields);
        }
        case 'GET':
          if (partitionKey) { this.batchIds.push(rk); return null; }
          return project(await this.getEntity(pk, rk), fields);
      }
    } catch (e) { throw restError(e); }
    return [];
  }

  protected async commitTransaction(extras: Extras): Promise<unknown[] | null> {
    if (!this.batchOps && !this.batchIds.length && !this.batchRecords.length) return null;
    const fields = extras[ApiOptions.FIELDS] ?? null;
    const partitionKey = phpEmpty(extras[PARTITION_KEY]) ? null : String(extras[PARTITION_KEY]);
    const client = await this.client();
    const submit = async () => {
      if (!this.batchOps?.length) return;
      // Las transacciones de Azure admiten hasta 100 operaciones de una misma partición.
      for (let i = 0; i < this.batchOps.length; i += 100) await client.submitTransaction(this.batchOps.slice(i, i + 100));
    };
    const byIds = async (): Promise<Row[]> => {
      const out: Row[] = [];
      for (const f of idsFilters(this.batchIds, partitionKey)) out.push(...(await this.queryEntities(this.transactionTable, f, fields, extras)));
      return out;
    };
    let out: Row[] = [];
    try {
      switch (this.action) {
        case 'POST': case 'PUT':
          await submit();
          out = this.batchRecords.map((r) => project(r, fields));
          break;
        case 'PATCH':
          await submit();
          out = await byIds();
          break;
        case 'DELETE':
          out = await byIds();
          await submit();
          break;
        case 'GET':
          out = await byIds();
          break;
      }
    } catch (e) {
      throw restError(e);
    } finally {
      this.batchOps = null;
      this.batchIds = [];
      this.batchRecords = [];
    }
    return out;
  }

  protected async rollbackTransaction(): Promise<void> {
    const ops = this.rollbackRecords as Row[];
    this.rollbackRecords = [];
    this.batchOps = null;
    if (!ops.length) return;
    const client = await this.client();
    for (const op of ops.reverse()) {
      try {
        if (op.op === 'delete') await client.deleteEntity(String(op.pk), String(op.rk));
        else await client.upsertEntity(rowToEntity(op.row as Row), 'Replace');
      } catch { /* se sigue con el resto */ }
    }
  }
}

export const AZURE_TABLE_TYPE = noSqlServiceType('azure_table', AZURE_SPEC, (info: ServiceInfo) => new AzureTableService(info), validateAzure);
