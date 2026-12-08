import type { Knex } from '@openfactory/core';
import {
  ApiOptions, BadRequestException, BaseRestResource, NotFoundException, ServiceResponse, SystemModel,
  type BaseRestService, type ModelContext, type ResourceFactory, type Row,
} from '@openfactory/core';

export const WRAPPER = 'resource';
export const WRAPPER_MSG = ` Please make sure record(s) are wrapped in a '${WRAPPER}' tag. Example: {"${WRAPPER}":[{"record":1},{"record":2}]}`;

/** ResourcesWrapper::unwrapResources: el arreglo bajo "resource", o el cuerpo si ya es una lista. */
export function unwrap(payload: unknown): Row[] {
  if (!payload || typeof payload !== 'object') return [];
  if (Array.isArray(payload)) return payload as Row[];
  const p = payload as Row;
  if (WRAPPER in p) {
    const v = p[WRAPPER];
    if (Array.isArray(v)) return v as Row[];
    return v && typeof v === 'object' ? [v as Row] : [];
  }
  return [];
}

function splitIds(v: string): string[] {
  return v.split(',').map((s) => s.trim()).filter((s) => s !== '');
}

/**
 * Recurso de sistema respaldado por un modelo, con la semántica de BaseSystemResource:
 * GET/POST/PATCH/DELETE (PUT es alias de PATCH), por id, por lista de ids, por filtro o por registros.
 */
export abstract class SystemResource extends BaseRestResource {
  protected verbAliases: Record<string, string> = { PUT: 'PATCH' };
  abstract readonly model: SystemModel;

  protected mctx(): ModelContext { return this.ctx.platform.modelContext(this.ctx); }

  /** Parámetros extra que el recurso agrega a cada operación (p. ej. admin=true). */
  protected get idField(): string { return this.request.param(ApiOptions.ID_FIELD, this.model.pk)!; }

  /** ResourcesWrapper::cleanResources para listas. */
  protected wrap(rows: Row[], meta?: Row): Row {
    let resource: unknown[] = rows;
    if (this.request.paramBool(ApiOptions.AS_LIST)) {
      const idf = this.idField.split(',').map((s) => s.trim()).filter(Boolean);
      resource = idf.length === 1 ? rows.map((r) => r[idf[0]]) : rows.map((r) => `(${idf.map((f) => r[f] ?? '').join(',')})`);
    }
    const out: Row = { [WRAPPER]: resource };
    if (meta && Object.keys(meta).length) out.meta = meta;
    return out;
  }

  /** Transforma un registro leído antes de responder (p. ej. agregar config). */
  protected async decorate(rows: Row[]): Promise<Row[]> { return rows; }

  protected async handleGET(): Promise<unknown> {
    const ctx = this.mctx();
    if (this.id) {
      const row = await this.model.selectById(this.id, this.request, ctx);
      return (await this.decorate([row]))[0];
    }
    const meta: Row = {};
    let rows: Row[];
    const ids = this.request.param(ApiOptions.IDS);
    const records = unwrap(this.request.payload);
    if (ids) rows = await this.model.selectByIds(splitIds(ids), this.request, ctx);
    else if (records.length) rows = await this.model.selectByIds(records.map((r) => r[this.model.pk]), this.request, ctx);
    else {
      rows = await this.model.selectByRequest(this.request, ctx);
      if (this.request.paramBool(ApiOptions.INCLUDE_COUNT)) meta.count = await this.model.count(this.request, ctx);
    }
    return this.wrap(await this.decorate(rows), meta);
  }

  /** Prepara los registros entrantes (BaseUserResource limpia vacíos, etc.). */
  protected prepareRecords(records: Row[]): Row[] { return records; }

  protected async createRecord(rec: Row, ctx: ModelContext, trx: Knex): Promise<unknown> {
    return this.model.createOne(rec, ctx, trx);
  }

  protected async updateRecord(id: unknown, rec: Row, ctx: ModelContext, trx: Knex): Promise<void> {
    return this.model.updateOne(id, rec, ctx, trx);
  }

  protected async deleteRecord(id: unknown, ctx: ModelContext, trx: Knex): Promise<Row> {
    return this.model.deleteOne(id, this.request, ctx, trx);
  }

  protected async handlePOST(): Promise<unknown> {
    if (this.id) throw new BadRequestException('Create record by identifier not currently supported.');
    const records = this.prepareRecords(unwrap(this.request.payload));
    if (!records.length) throw new BadRequestException('No record(s) detected in request.' + WRAPPER_MSG);
    const ctx = this.mctx();
    const out = await this.model.batch(records, this.request, ctx, 'created', async (rec, trx) => {
      const id = await this.createRecord(rec, ctx, trx);
      return (await this.model.writeResult([id], this.request, { ...ctx, db: trx }, false))[0];
    });
    return new ServiceResponse(this.wrap(out as Row[]), 201);
  }

  protected async handlePATCH(): Promise<unknown> {
    const ctx = this.mctx();
    if (this.id) {
      const payload = (this.request.payload ?? {}) as Row;
      if (!payload || typeof payload !== 'object' || !Object.keys(payload).length) {
        throw new BadRequestException('There are no fields in the record to create . ');
      }
      await this.updateRecord(this.id, payload, ctx, ctx.db);
      return (await this.model.writeResult([this.id], this.request, ctx, true))[0];
    }
    const records = this.prepareRecords(unwrap(this.request.payload));
    if (!records.length) throw new BadRequestException('No record(s) detected in request.' + WRAPPER_MSG);
    const ids = this.request.param(ApiOptions.IDS);
    const filter = this.request.param(ApiOptions.FILTER);
    let pairs: [unknown, Row][];
    if (ids) pairs = splitIds(ids).map((id) => [id, records[0]]);
    else if (filter) pairs = (await this.model.idsByFilter(filter, this.request, ctx)).map((id) => [id, records[0]]);
    else {
      pairs = records.map((r) => {
        const id = r[this.model.pk];
        return [id, r];
      });
    }
    const out = await this.model.batch(pairs, this.request, ctx, 'updated', async ([id, rec], trx) => {
      if (id == null || id === '') throw new BadRequestException(`Identifying field "${this.model.pk}" can not be empty for update request.`);
      const data = { ...rec };
      delete data[this.model.pk];
      await this.updateRecord(id, data, ctx, trx);
      return (await this.model.writeResult([id], this.request, { ...ctx, db: trx }, false))[0];
    });
    return this.wrap(out as Row[]);
  }

  protected async handleDELETE(): Promise<unknown> {
    const ctx = this.mctx();
    if (this.id) return this.deleteRecord(this.id, ctx, ctx.db);
    const ids = this.request.param(ApiOptions.IDS);
    let list: unknown[];
    if (ids) list = splitIds(ids);
    else {
      const records = unwrap(this.request.payload);
      const filter = this.request.param(ApiOptions.FILTER);
      if (records.length) list = records.map((r) => r[this.model.pk]);
      else if (filter) list = await this.model.idsByFilter(filter, this.request, ctx);
      else if (this.request.paramBool(ApiOptions.FORCE)) list = await this.model.idsByFilter('', this.request, ctx);
      else throw new BadRequestException('No filter or records given for delete request.');
    }
    const out = await this.model.batch(list, this.request, ctx, 'deleted', (id, trx) => this.deleteRecord(id, ctx, trx));
    return this.wrap(out as Row[]);
  }
}

/** Crea la clase de recurso para un modelo dado. */
export function modelResource(model: SystemModel, base: typeof SystemResource = SystemResource): ResourceFactory {
  const Base = base as unknown as new (s: BaseRestService) => SystemResource;
  return class extends Base { readonly model = model; } as unknown as ResourceFactory;
}

/** Recurso de solo lectura (ReadOnlySystemResource). */
export abstract class ReadOnlyResource extends BaseRestResource {
  protected abstract list(): Promise<Row[]>;
  protected idKey = 'name';
  protected async handleGET(): Promise<unknown> {
    const all = await this.list();
    if (this.id) {
      const one = all.find((r) => String(r[this.idKey]) === this.id);
      if (!one) throw new NotFoundException(`Record with identifier '${this.id}' not found.`);
      return filterFields(one, this.request.param(ApiOptions.FIELDS));
    }
    const rows = all.map((r) => filterFields(r, this.request.param(ApiOptions.FIELDS)));
    if (this.request.paramBool(ApiOptions.AS_LIST)) return { [WRAPPER]: all.map((r) => r[this.idKey]) };
    return { [WRAPPER]: rows };
  }
}

export function filterFields(r: Row, fields: string | undefined): Row {
  if (!fields || fields === '*') return r;
  const keep = fields.split(',').map((s) => s.trim());
  return Object.fromEntries(Object.entries(r).filter(([k]) => keep.includes(k)));
}
