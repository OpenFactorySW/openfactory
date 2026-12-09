import {
  ApiOptions, BadRequestException, BaseRestResource, BatchException, InternalServerErrorException, NotFoundException, RestException,
  type Row,
} from '@openfactory/core';
import type { NoSqlService } from './service.ts';
import {
  NO_RECORDS, batchEntry, cleanResources, idsAsRecords, interpretRecordValues, isPlainObject, phpEmpty, printR, removeIds,
  requestParams, requireMoreFields, splitComma, unwrapResources, validateAsArray, type RecordSet,
} from './util.ts';

/** Campo identificador de una tabla (ColumnSchema reducido). */
export interface IdInfo { name: string; type: string; required: boolean }

/** Opciones de la petición (parámetros, más los que vengan en el cuerpo). */
export type Extras = Row;

const OPTIONAL = [
  ApiOptions.FIELDS, ApiOptions.IDS, ApiOptions.FILTER, ApiOptions.LIMIT, ApiOptions.OFFSET, ApiOptions.ORDER,
  ApiOptions.GROUP, ApiOptions.COUNT_ONLY, ApiOptions.PARAMS, ApiOptions.CONTINUE, ApiOptions.ROLLBACK,
];

/** array_get_bool de DF. */
export function optBool(o: Extras, k: string): boolean {
  const v = o[k];
  if (v === undefined || v === null) return false;
  if (typeof v === 'boolean') return v;
  return ['1', 'true', 'yes', 'on', 'y'].includes(String(v).toLowerCase());
}

/** Lote: errores por registro con la semántica de BaseDbTableResource. */
class BatchState {
  out: unknown[] = [];
  errors = false;
  errorIndexes: number[] = [];
}

/**
 * _table de un servicio NoSQL: port de BaseDbTableResource (df-database, Apache-2.0).
 * Cada motor implementa los ganchos de transacción (initTransaction, addToTransaction,
 * commitTransaction, rollbackTransaction) y la lectura por filtro.
 */
export abstract class NoSqlTableResource extends BaseRestResource {
  protected verbAliases: Record<string, string> = {};
  protected get svc(): NoSqlService { return this.service as unknown as NoSqlService; }

  // Estado de la transacción en curso.
  protected transactionTable = '';
  protected tableIdsInfo: IdInfo[] = [];
  protected batchRecords: Row[] = [];
  protected batchIds: unknown[] = [];
  protected rollbackRecords: unknown[] = [];

  protected get tableName(): string { return this.resourceParts[0] ?? ''; }
  protected get recordId(): string | null { return this.resourceParts.length > 1 ? this.resourceParts.slice(1).join('/') : null; }

  /** Campo por el que as_list arma la lista (RESOURCE_IDENTIFIER). */
  protected resourceIdentifier = 'name';

  protected eventTargets(): { name: string; resource: string }[] {
    const base = `${this.service.info.name}._table`;
    const p = this.resourceParts;
    if (p.length === 0 || p.length > 2) return [{ name: base, resource: p.join('/') }];
    if (p.length === 1) return [{ name: `${base}.{table_name}`, resource: p[0] }, { name: `${base}.${p[0]}`, resource: p[0] }];
    return [{ name: `${base}.{table_name}.{id}`, resource: p.join('/') }, { name: `${base}.${p[0]}.{id}`, resource: p[1] }];
  }

  // ---------------------------------------------------------------- ganchos del motor

  /** Campos identificadores; puede ajustar los pedidos (id_field / id_type). */
  protected abstract getIdsInfo(table: string, requestedFields: string[] | null, requestedTypes: string[] | null): Promise<IdInfo[]>;
  abstract retrieveRecordsByFilter(table: string, filter: unknown, params: Row, extras: Extras): Promise<RecordSet | number>;
  protected abstract addToTransaction(record: Row | null, id: unknown, extras: Extras, rollback: boolean, cont: boolean, single: boolean): Promise<unknown>;
  protected abstract commitTransaction(extras: Extras): Promise<unknown[] | null>;
  protected abstract rollbackTransaction(): Promise<void>;

  /** Convierte un id recibido al tipo nativo del campo (typecastToNative). */
  protected typecastId(value: unknown, info: IdInfo): unknown {
    if (value === null || value === undefined || typeof value === 'object') return value;
    switch (info.type) {
      case 'integer': case 'id': case 'bigint': return Number.isNaN(Number(value)) ? value : Number.parseInt(String(value), 10);
      case 'float': case 'double': case 'decimal': return Number(value);
      case 'boolean': return ['1', 'true'].includes(String(value).toLowerCase());
      case 'string': case 'text': return String(value);
      default: return value;
    }
  }

  /** addToTransaction por defecto: acumula para commitTransaction. */
  protected queue(record: Row | null, id: unknown): null {
    if (record && !phpEmpty(record)) this.batchRecords.push(record);
    if (id !== null && id !== undefined) this.batchIds.push(id);
    return null;
  }

  protected addToRollback(record: unknown): void {
    if (record !== null && record !== undefined && !phpEmpty(record)) this.rollbackRecords.push(record);
  }

  protected async initTransaction(table: string, idFields: string[] | null, idTypes: string[] | null, requireIds = true): Promise<string[] | null> {
    this.transactionTable = table;
    this.tableIdsInfo = await this.getIdsInfo(table, idFields, idTypes);
    this.batchRecords = [];
    this.batchIds = [];
    this.rollbackRecords = [];
    if (requireIds && !this.tableIdsInfo.length) throw new InternalServerErrorException('Identifying field(s) could not be determined.');
    return this.tableIdsInfo.map((i) => i.name);
  }

  /** checkForIds: el id del registro (o el valor suelto), false si falta y es obligatorio. */
  protected checkForIds(record: unknown, idsInfo: IdInfo[], extras: Extras | null, onCreate = false): unknown {
    let id: unknown = null;
    if (idsInfo.length === 1) {
      const info = idsInfo[0];
      const value = isPlainObject(record) ? record[info.name] : record;
      if (value !== null && value !== undefined) id = Array.isArray(value) || isPlainObject(value) ? value : this.typecastId(value, info);
      else if (onCreate && info.required && phpEmpty(extras?.[info.name])) return false;
    } else if (idsInfo.length > 1) {
      const ids: Row = {};
      for (const info of idsInfo) {
        const value = isPlainObject(record) ? record[info.name] : record;
        if (value !== null && value !== undefined) ids[info.name] = Array.isArray(value) || isPlainObject(value) ? value : this.typecastId(value, info);
        else if (onCreate && info.required && phpEmpty(extras?.[info.name])) return false;
      }
      id = ids;
    }
    if (id !== null) return id;
    return onCreate ? null : false;
  }

  /** parseRecord por defecto: reemplaza lookups (los motores sin esquema aceptan cualquier campo). */
  protected parseRecord(record: Row, _forUpdate = false): Row {
    return interpretRecordValues(record, this.ctx.session);
  }

  protected maxRecords(): number { return this.svc.maxRecords(1000); }

  // ---------------------------------------------------------------- petición

  protected options(): Extras {
    const opts: Extras = { ...this.request.params };
    const payload = this.request.payload;
    for (const k of OPTIONAL) {
      if (!(k in opts) && isPlainObject(payload) && k in payload) opts[k] = payload[k];
    }
    if (this.action === 'GET' && !(ApiOptions.FIELDS in opts)) opts[ApiOptions.FIELDS] = '*';
    return opts;
  }

  private async resolveTable(): Promise<string> {
    const real = await this.svc.findTable(this.ctx, this.tableName, this.request.paramBool('refresh'));
    if (!real) throw new NotFoundException(`Table "${this.tableName}" does not exist in the database.`);
    return real;
  }

  private finish(result: unknown): unknown {
    if (result && typeof result === 'object' && 'rows' in (result as RecordSet)) {
      const rs = result as RecordSet;
      const out = cleanResources(rs.rows, this.request.paramBool(ApiOptions.AS_LIST), this.request.param(ApiOptions.ID_FIELD) ?? this.resourceIdentifier, !!rs.meta) as Row;
      if (rs.meta && !phpEmpty(rs.meta)) out.meta = rs.meta;
      return out;
    }
    if (Array.isArray(result)) {
      return cleanResources(result, this.request.paramBool(ApiOptions.AS_LIST), this.request.param(ApiOptions.ID_FIELD) ?? this.resourceIdentifier, false);
    }
    return result;
  }

  protected async handleGET(): Promise<unknown> {
    if (!this.tableName) return this.listTables();
    const table = await this.resolveTable();
    const options = this.options();
    const refresh = optBool(options, ApiOptions.REFRESH);
    const cache = this.svc.cacheEnabled ? this.svc.serviceCache(this.ctx) : null;
    let paramKey = '';
    if (cache) {
      paramKey = Object.entries(this.request.params).map(([k, v]) => [k.toLowerCase(), v] as const)
        .filter(([k, v]) => k !== '_' && !(k === ApiOptions.FIELDS && v === '*') && v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
        .map(([k, v]) => `${k}=${v}`).join('&');
    }
    const cached = async (key: string, fn: () => Promise<unknown>): Promise<unknown> => {
      if (!cache) return fn();
      if (!refresh) {
        const hit = await cache.get<unknown>(key);
        if (hit !== undefined && hit !== null) return hit;
      }
      const r = await fn();
      await cache.put(key, r, this.svc.cacheTtl());
      return r;
    };
    if (this.recordId !== null) {
      const key = `${table.toLowerCase()}:${this.recordId}${paramKey ? `:${paramKey}` : ''}`;
      return cached(key, () => this.retrieveRecordById(table, this.recordId, options));
    }
    const ids = options[ApiOptions.IDS];
    const key = `${table}${paramKey ? `:${paramKey}` : ''}`;
    if (ids !== undefined && ids !== null) return cached(key, async () => this.finish(await this.retrieveRecordsByIds(table, ids, options)));
    const records = unwrapResources(this.request.payload);
    if (records.length) return this.finish(await this.retrieveRecords(table, records, options));
    return cached(key, async () => this.finish(await this.retrieveRecordsByFilter(table, options[ApiOptions.FILTER], requestParams(this.request, options), options)));
  }

  /** _table sin tabla: lista de tablas. */
  protected async listTables(): Promise<unknown> {
    let names = await this.svc.cachedTableNames(this.ctx, true);
    if (!this.ctx.session.isSysAdmin) names = names.filter((n) => this.ctx.session.getServicePermissions(this.service.info.name, `_table/${n}`) > 0);
    if (this.request.paramBool(ApiOptions.AS_LIST)) return { resource: names };
    const fields = splitComma(this.request.param(ApiOptions.FIELDS));
    if (fields.some((f) => f !== 'name')) {
      const out: Row[] = [];
      for (const n of names) {
        const d = await this.svc.describeTable(this.ctx, n);
        const row: Row = { name: n, label: d.label, plural: d.plural, is_view: false };
        out.push(fields.includes('*') ? row : Object.fromEntries(Object.entries(row).filter(([k]) => fields.includes(k))));
      }
      return { resource: out };
    }
    return { resource: names.map((name) => ({ name })) };
  }

  protected async handlePOST(): Promise<unknown> {
    if (!this.tableName) return false;
    const table = await this.resolveTable();
    if (this.recordId !== null) throw new BadRequestException('Create record by identifier not currently supported.');
    const records = unwrapResources(this.request.payload);
    if (!records.length) throw new BadRequestException(NO_RECORDS);
    return this.finish(await this.createRecords(table, records, this.options()));
  }

  protected async handlePUT(): Promise<unknown> { return this.update(false); }
  protected async handlePATCH(): Promise<unknown> { return this.update(true); }

  private async update(patch: boolean): Promise<unknown> {
    if (!this.tableName) return false;
    const table = await this.resolveTable();
    const options = this.options();
    const payload = this.request.payload;
    if (this.recordId !== null) {
      return patch ? this.patchRecordById(table, payload, this.recordId, options) : this.updateRecordById(table, payload, this.recordId, options);
    }
    const records = unwrapResources(payload);
    if (!records.length) throw new BadRequestException(NO_RECORDS);
    const ids = options[ApiOptions.IDS];
    let result: unknown;
    if (ids !== undefined && ids !== null && ids !== '') {
      result = patch ? await this.patchRecordsByIds(table, records[0], ids, options) : await this.updateRecordsByIds(table, records[0], ids, options);
    } else {
      const filter = options[ApiOptions.FILTER];
      if (!phpEmpty(filter)) {
        const params = requestParams(this.request, options);
        result = patch ? await this.patchRecordsByFilter(table, records[0], filter, params, options) : await this.updateRecordsByFilter(table, records[0], filter, params, options);
      } else {
        result = patch ? await this.patchRecords(table, records, options) : await this.updateRecords(table, records, options);
      }
    }
    return this.finish(result);
  }

  protected async handleDELETE(): Promise<unknown> {
    if (!this.tableName) return false;
    const table = await this.resolveTable();
    const options = this.options();
    if (this.recordId !== null) return this.deleteRecordById(table, this.recordId, options);
    const ids = options[ApiOptions.IDS];
    let result: unknown;
    if (ids !== undefined && ids !== null && ids !== '') result = await this.deleteRecordsByIds(table, ids, options);
    else {
      const records = unwrapResources(this.request.payload);
      if (records.length) result = await this.deleteRecords(table, records, options);
      else {
        const filter = options[ApiOptions.FILTER];
        if (!phpEmpty(filter)) result = await this.deleteRecordsByFilter(table, filter, requestParams(this.request, options), options);
        else {
          if (!optBool(options, ApiOptions.FORCE)) throw new BadRequestException('No filter or records given for delete request.');
          return this.truncateTable(table, options);
        }
      }
    }
    return this.finish(result);
  }

  // ---------------------------------------------------------------- lotes

  private idFieldsOpt(extras: Extras): string[] | null {
    const v = extras[ApiOptions.ID_FIELD];
    return v === undefined || v === null || v === '' ? null : splitComma(v);
  }
  private idTypesOpt(extras: Extras): string[] | null {
    const v = extras[ApiOptions.ID_TYPE];
    return v === undefined || v === null || v === '' ? null : splitComma(v);
  }

  /** Recorre los elementos con continue/rollback y arma el error de lote. */
  private async runBatch(
    items: unknown[], extras: Extras, verb: string, rollback: boolean, cont: boolean,
    each: (item: unknown, index: number) => Promise<unknown>,
  ): Promise<unknown[]> {
    const st = new BatchState();
    for (let i = 0; i < items.length; i++) {
      try {
        st.out[i] = await each(items[i], i);
      } catch (e) {
        st.errors = true;
        st.errorIndexes.push(i);
        st.out[i] = e;
        if (rollback || !cont) break;
      }
    }
    if (st.errors) {
      let msg = `Batch Error: Not all requested records could be ${verb}.`;
      if (rollback) {
        await this.rollbackTransaction();
        msg += ' All changes rolled back.';
      }
      throw this.batchError(st.out, msg);
    }
    const result = await this.commitTransaction(extras);
    return result ?? st.out;
  }

  /** BatchException con el detalle por registro. */
  protected batchError(out: unknown[], msg: string): BatchException {
    const errors: number[] = [];
    const resource = out.map((r, i) => {
      if (r instanceof Error || r instanceof RestException) { errors.push(i); return batchEntry(r); }
      return r;
    });
    const ex = new BatchException(msg, { error: errors, resource });
    (ex as BatchException & { raw?: unknown[] }).raw = out;
    return ex;
  }

  /** BatchException::pickResponse(0) de las operaciones de un solo registro. */
  private async single<T>(table: string, verb: string, fn: () => Promise<unknown[]>): Promise<unknown> {
    try {
      const r = await fn();
      return r[0] ?? [];
    } catch (e) {
      if (e instanceof BatchException) {
        const raw = (e as BatchException & { raw?: unknown[] }).raw;
        const first = raw?.[0];
        if (first instanceof Error) throw first;
        return first;
      }
      throw new InternalServerErrorException(`Failed to ${verb} records from '${table}'.\n${(e as Error).message}`);
    }
  }

  private checkRollbackContinue(rollback: boolean, cont: boolean): void {
    if (rollback && cont) throw new BadRequestException('Rollback and continue operations can not be requested at the same time.');
  }

  async createRecords(table: string, records0: unknown, extras: Extras): Promise<unknown[]> {
    const records = validateAsArray(records0, null, true, 'The request contains no valid record sets.') as unknown[];
    const single = records.length === 1;
    const rollback = optBool(extras, ApiOptions.ROLLBACK);
    const cont = optBool(extras, ApiOptions.CONTINUE);
    this.checkRollbackContinue(rollback, cont);
    const idFields = await this.initTransaction(table, this.idFieldsOpt(extras), this.idTypesOpt(extras), false);
    extras.id_fields = idFields;
    extras.require_more = requireMoreFields(extras[ApiOptions.FIELDS], idFields);
    return this.runBatch(records, extras, 'created', rollback, cont, async (record, index) => {
      const id = this.checkForIds(record, this.tableIdsInfo, extras, true);
      if (id === false) throw new BadRequestException(`Required id field(s) not found in record ${index}: ${printR(record)}`);
      return this.addToTransaction(record as Row, id, extras, rollback, cont, single);
    });
  }

  private async recordsBatch(table: string, records0: unknown, extras: Extras, patch: boolean): Promise<unknown[]> {
    const records = validateAsArray(records0, null, true, 'The request contains no valid record sets.') as unknown[];
    const single = records.length === 1;
    const rollback = optBool(extras, ApiOptions.ROLLBACK);
    const cont = optBool(extras, ApiOptions.CONTINUE);
    this.checkRollbackContinue(rollback, cont);
    const idFields = await this.initTransaction(table, this.idFieldsOpt(extras), this.idTypesOpt(extras));
    extras.id_fields = idFields;
    extras.require_more = requireMoreFields(extras[ApiOptions.FIELDS], idFields);
    void patch;
    return this.runBatch(records, extras, 'updated', rollback, cont, async (record, index) => {
      const id = this.checkForIds(record, this.tableIdsInfo, extras);
      if (id === false) throw new BadRequestException(`Required id field(s) not found in record ${index}: ${printR(record)}`);
      return this.addToTransaction(record as Row, id, extras, rollback, cont, single);
    });
  }

  async updateRecords(table: string, records: unknown, extras: Extras): Promise<unknown[]> { return this.recordsBatch(table, records, extras, false); }
  async patchRecords(table: string, records: unknown, extras: Extras): Promise<unknown[]> { return this.recordsBatch(table, records, extras, true); }

  private async byIdsBatch(table: string, record0: unknown, ids0: unknown, extras: Extras, verb: string): Promise<unknown[]> {
    const record = (record0 === null ? null : validateAsArray(record0, null, false, 'There are no fields in the record.')) as Row | null;
    const ids = validateAsArray(ids0, ',', true, 'The request contains no valid identifiers.') as unknown[];
    const single = ids.length === 1;
    const rollback = verb === 'retrieved' ? false : optBool(extras, ApiOptions.ROLLBACK);
    const cont = optBool(extras, ApiOptions.CONTINUE);
    if (verb !== 'retrieved') this.checkRollbackContinue(rollback, cont);
    const idFields = await this.initTransaction(table, this.idFieldsOpt(extras), this.idTypesOpt(extras));
    extras.id_fields = idFields;
    extras.require_more = requireMoreFields(extras[ApiOptions.FIELDS], idFields);
    if (record) {
      const rec = { ...record };
      removeIds(rec, idFields);
      extras.updates = rec;
    }
    return this.runBatch(ids, extras, verb, rollback, cont, async (id0, index) => {
      const id = this.checkForIds(id0, this.tableIdsInfo, extras, true);
      if (id === false) throw new BadRequestException(`Required id field(s) not valid in request ${index}: ${printR(id0)}`);
      return this.addToTransaction(null, id, extras, rollback, cont, single);
    });
  }

  async updateRecordsByIds(table: string, record: unknown, ids: unknown, extras: Extras): Promise<unknown[]> { return this.byIdsBatch(table, record, ids, extras, 'updated'); }
  async patchRecordsByIds(table: string, record: unknown, ids: unknown, extras: Extras): Promise<unknown[]> { return this.byIdsBatch(table, record, ids, extras, 'updated'); }
  async deleteRecordsByIds(table: string, ids: unknown, extras: Extras): Promise<unknown[]> { return this.byIdsBatch(table, null, ids, extras, 'deleted'); }
  async retrieveRecordsByIds(table: string, ids: unknown, extras: Extras): Promise<unknown[]> { return this.byIdsBatch(table, null, ids, extras, 'retrieved'); }

  async updateRecordById(table: string, record: unknown, id: unknown, extras: Extras): Promise<unknown> {
    validateAsArray(record, null, false, 'The request contains no valid record fields.');
    return this.single(table, 'update', () => this.updateRecordsByIds(table, record, id, extras));
  }
  async patchRecordById(table: string, record: unknown, id: unknown, extras: Extras): Promise<unknown> {
    validateAsArray(record, null, false, 'The request contains no valid record fields.');
    return this.single(table, 'patch', () => this.patchRecordsByIds(table, record, id, extras));
  }
  async deleteRecordById(table: string, id: unknown, extras: Extras): Promise<unknown> {
    return this.single(table, 'delete', () => this.deleteRecordsByIds(table, id, extras));
  }
  async retrieveRecordById(table: string, id: unknown, extras: Extras): Promise<unknown> {
    return this.single(table, 'retrieve', () => this.retrieveRecordsByIds(table, id, extras));
  }

  /** Ids de registros (recordsAsIds). */
  protected async idsOf(table: string, records: unknown[], extras: Extras, onCreate = false): Promise<unknown[]> {
    const info = await this.getIdsInfo(table, this.idFieldsOpt(extras), this.idTypesOpt(extras));
    if (!info.length) throw new InternalServerErrorException('Identifying field(s) could not be determined.');
    return records.map((r) => this.checkForIds(r, info, extras, onCreate));
  }

  async retrieveRecords(table: string, records0: unknown, extras: Extras): Promise<unknown[]> {
    const records = validateAsArray(records0, null, true, 'The request contains no valid record sets.') as unknown[];
    return this.retrieveRecordsByIds(table, await this.idsOf(table, records, extras), extras);
  }

  async deleteRecords(table: string, records0: unknown, extras: Extras): Promise<unknown[]> {
    const records = validateAsArray(records0, null, true, 'The request contains no valid record sets.') as unknown[];
    return this.deleteRecordsByIds(table, await this.idsOf(table, records, extras), extras);
  }

  /** Lee por filtro solo los ids y aplica la operación por ids. */
  private async byFilter(table: string, filter: unknown, params: Row, extras: Extras, fn: (ids: unknown[]) => Promise<unknown[]>): Promise<unknown[]> {
    const fields = extras[ApiOptions.FIELDS];
    const rs = await this.retrieveRecordsByFilter(table, filter, params, { ...extras, [ApiOptions.FIELDS]: '' });
    const rows = typeof rs === 'number' ? [] : rs.rows;
    const ids = await this.idsOf(table, rows, extras);
    if (!ids.length) return [];
    extras[ApiOptions.FIELDS] = fields;
    return fn(ids);
  }

  async updateRecordsByFilter(table: string, record: unknown, filter: unknown, params: Row, extras: Extras): Promise<unknown[] | RecordSet> {
    validateAsArray(record, null, false, 'There are no fields in the record.');
    return this.byFilter(table, filter, params, extras, (ids) => this.updateRecordsByIds(table, record, ids, extras));
  }
  async patchRecordsByFilter(table: string, record: unknown, filter: unknown, params: Row, extras: Extras): Promise<unknown[] | RecordSet> {
    validateAsArray(record, null, false, 'There are no fields in the record.');
    return this.byFilter(table, filter, params, extras, (ids) => this.patchRecordsByIds(table, record, ids, extras));
  }
  async deleteRecordsByFilter(table: string, filter: unknown, params: Row, extras: Extras): Promise<unknown[] | RecordSet> {
    return this.byFilter(table, filter, params, extras, (ids) => this.deleteRecordsByIds(table, ids, extras));
  }

  async truncateTable(table: string, extras: Extras): Promise<unknown> {
    const rs = await this.retrieveRecordsByFilter(table, null, {}, extras);
    if (typeof rs !== 'number' && rs.rows.length) await this.deleteRecords(table, rs.rows, extras);
    return { success: true };
  }

  /** findByIds genérico para los commits: busca y marca los que faltan. */
  protected matchByIds(ids: unknown[], rows: Row[], idField: string): unknown[] {
    if (!rows.length) throw new NotFoundException('No records were found using the given identifiers.');
    if (ids.length === rows.length) return rows;
    const out: unknown[] = [];
    let errors = false;
    ids.forEach((id, i) => {
      const r = rows.find((x) => String(x[idField]) === String(id));
      if (r) out[i] = r;
      else { errors = true; out[i] = new NotFoundException(`Record with identifier '${printR(id)}' not found.`); }
    });
    if (errors) throw this.batchError(out, 'Batch Error: Not all requested records could be retrieved.');
    return out;
  }

  protected idsAsRecords(ids: unknown[], idField: string[]): Row[] { return idsAsRecords(ids, idField); }
}
