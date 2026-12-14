import type { Knex } from 'knex';
import { SYSTEM_SCHEMA, type TableMeta } from './schema-meta.ts';
import './schema-meta-scheduler.ts';
import { ApiOptions } from './enums.ts';
import { BadRequestException, BatchException, NotFoundException, RestException, ValidationException, toRestException } from './errors.ts';
import { applyFilter } from './filter.ts';
import { nowString } from './db.ts';
import type { ServiceRequest } from './request.ts';
import type { SessionContext } from './session.ts';
import { decrypt, encrypt } from './crypto.ts';
import { explicitIdFor, insertWithId } from './keep-ids.ts';

export type Row = Record<string, unknown>;

/** Lo que un modelo necesita del entorno para leer y escribir. */
export interface ModelContext {
  db: Knex;
  session: SessionContext;
  appKey: string;
  maxRecordsReturned: number;
  /** Para atributos calculados que necesitan resolver otros datos (p. ej. launch_url). */
  services?: { nameById(id: number): Promise<string | undefined>; baseUrl: string };
}

export type Cast = 'boolean' | 'integer' | 'array' | 'encrypted';

/**
 * Definición de un modelo de sistema. Reproduce lo que hacía cada modelo Eloquent de df-core:
 * columnas ocultas, casts, atributos agregados ($appends), validación y hooks de guardado.
 */
export interface ModelDef {
  table: string;
  /** Nombre del recurso para mensajes; por defecto el de la tabla. */
  pk?: string;
  hidden?: string[];
  casts?: Record<string, Cast>;
  /** Atributos calculados que se agregan al final de cada registro leído. */
  appends?: Record<string, (row: Row, ctx: ModelContext) => unknown>;
  /** Campos que se aceptan al crear/actualizar; si falta, se aceptan todas las columnas salvo PK y sellos. */
  fillable?: string[];
  /** Restricción fija de consulta (p. ej. admin: is_sys_admin = 1). */
  scope?: (qb: Knex.QueryBuilder) => void;
  /** Valores que se fuerzan al crear. */
  createDefaults?: Row;
  /** Reglas "required" por campo al crear, con mensaje opcional. */
  required?: Record<string, string>;
  /** Validación propia; lanza ValidationException o BadRequestException. */
  validate?: (rec: Row, op: { isCreate: boolean; id?: unknown; ctx: ModelContext }) => Promise<void> | void;
  /** Transforma el registro entrante antes de guardarlo. */
  beforeSave?: (rec: Row, op: { isCreate: boolean; id?: unknown; ctx: ModelContext }) => Promise<Row> | Row;
  /** Transforma el registro saliente (después de casts). */
  afterRead?: (row: Row, ctx: ModelContext) => Row;
  /** Se ejecuta después de crear o actualizar. */
  afterSave?: (id: unknown, op: { isCreate: boolean; ctx: ModelContext }) => Promise<void> | void;
  /** Se ejecuta antes de borrar; puede lanzar para impedirlo. */
  beforeDelete?: (row: Row, ctx: ModelContext) => Promise<void> | void;
  afterDelete?: (row: Row, ctx: ModelContext) => Promise<void> | void;
  /** Campos que se agregan a "fields" en las lecturas (cleanFields de DF, p. ej. private en lookups). */
  alwaysFields?: string[];
  /** Sobrescribe la carga de relaciones (por nombre). */
  extraRelations?: Record<string, RelationDef>;
}

export interface RelationDef {
  name: string;
  type: 'belongs_to' | 'has_many' | 'many_many';
  refTable: string;
  /** belongs_to: columna local; has_many: columna en la tabla hija. */
  field: string;
  refField: string;
  junction?: { table: string; field: string; refField: string };
}

/** Relaciones derivadas de las llaves foráneas, con los mismos nombres que DreamFactory. */
export function relationsFor(table: string): RelationDef[] {
  const meta = SYSTEM_SCHEMA[table];
  if (!meta) return [];
  const out: RelationDef[] = [];
  for (const fk of meta.foreignKeys) {
    out.push({ name: `${fk.refTable}_by_${fk.column}`, type: 'belongs_to', refTable: fk.refTable, field: fk.column, refField: fk.refColumn });
  }
  for (const [other, om] of Object.entries(SYSTEM_SCHEMA)) {
    const toMe = om.foreignKeys.filter((f) => f.refTable === table);
    for (const fk of toMe) {
      out.push({ name: `${other}_by_${fk.column}`, type: 'has_many', refTable: other, field: fk.column, refField: fk.refColumn });
      for (const fk2 of om.foreignKeys) {
        if (fk2 === fk || fk2.column === fk.column) continue;
        out.push({
          name: `${fk2.refTable}_by_${other}`, type: 'many_many', refTable: fk2.refTable, field: fk.refColumn, refField: fk2.refColumn,
          junction: { table: other, field: fk.column, refField: fk2.column },
        });
      }
    }
  }
  // Nombres únicos (DreamFactory se queda con la primera aparición).
  const seen = new Set<string>();
  return out.filter((r) => (seen.has(r.name) ? false : (seen.add(r.name), true)));
}

const registry = new Map<string, ModelDef>();
export function registerModelFormat(def: ModelDef): void { if (!registry.has(def.table)) registry.set(def.table, def); }

function splitList(v: string | undefined): string[] {
  return (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

export class SystemModel {
  readonly meta: TableMeta;
  readonly pk: string;
  readonly columns: string[];
  readonly relations: RelationDef[];

  constructor(readonly def: ModelDef) {
    const meta = SYSTEM_SCHEMA[def.table];
    if (!meta) throw new Error(`Tabla de sistema desconocida: ${def.table}`);
    this.meta = meta;
    this.pk = def.pk ?? meta.primaryKey[0] ?? 'id';
    this.columns = meta.columns.map((c) => c.name);
    this.relations = [...relationsFor(def.table), ...Object.values(def.extraRelations ?? {})];
    registerModelFormat(def);
  }

  private hasCol(c: string): boolean { return this.columns.includes(c); }
  private boolCols(): string[] { return this.meta.columns.filter((c) => c.type === 'boolean').map((c) => c.name); }

  query(ctx: ModelContext): Knex.QueryBuilder {
    const qb = ctx.db(this.def.table);
    this.def.scope?.(qb);
    return qb;
  }

  // ------------------------------------------------------------------ lectura

  /** Convierte una fila de BD al formato de salida: casts, ocultos, appends. */
  async format(row: Row, ctx: ModelContext, fields?: string[], withAppends = true): Promise<Row> {
    return formatRow(this.def, this.meta, row, ctx, fields, withAppends);
  }

  /** Campos pedidos más los que el modelo siempre agrega (cleanFields de DF). */
  private readFields(req: ServiceRequest): string[] {
    const fields = splitList(req.param(ApiOptions.FIELDS));
    if (!fields.length || fields.includes('*') || !this.def.alwaysFields) return fields;
    return [...fields, ...this.def.alwaysFields.filter((f) => !fields.includes(f))];
  }

  private selectColumns(fields: string[] | undefined): string[] | '*' {
    // Con atributos calculados se leen todas las columnas: los appends pueden depender de otras.
    if (!fields || fields.length === 0 || fields.includes('*') || this.def.appends) return '*';
    const cols = fields.filter((f) => this.hasCol(f));
    if (!cols.includes(this.pk)) cols.push(this.pk);
    return cols;
  }

  private applyOrder(qb: Knex.QueryBuilder, order: string | undefined): void {
    for (const part of splitList(order)) {
      const [col, dirRaw] = part.split(/\s+/);
      if (!this.hasCol(col)) throw new BadRequestException(`Invalid order by clause in request: '${part}'`);
      const dir = (dirRaw ?? 'asc').toLowerCase() === 'desc' ? 'desc' : 'asc';
      qb.orderBy(col, dir);
    }
  }

  private filterOpts(req: ServiceRequest | undefined, ctx: ModelContext) {
    let params: Record<string, unknown> | undefined;
    const p = (req?.payload as Row | undefined)?.params;
    if (p && typeof p === 'object') params = p as Record<string, unknown>;
    return { columns: this.columns, booleans: this.boolCols(), replaceLookups: (v: string) => ctx.session.replaceLookups(v, true), params };
  }

  async selectByRequest(req: ServiceRequest, ctx: ModelContext): Promise<Row[]> {
    const fields = this.readFields(req);
    const qb = this.query(ctx).select(this.selectColumns(fields));
    applyFilter(qb, req.param(ApiOptions.FILTER), this.filterOpts(req, ctx));
    const order = req.param(ApiOptions.ORDER);
    if (order) this.applyOrder(qb, order); else qb.orderBy(this.pk, 'asc');
    const max = ctx.maxRecordsReturned;
    let limit = req.paramInt(ApiOptions.LIMIT, max)!;
    if (limit < 1 || limit > max) limit = max;
    qb.limit(limit);
    const offset = req.paramInt(ApiOptions.OFFSET, 0)!;
    if (offset > 0) qb.offset(offset);
    const rows = (await qb) as Row[];
    return this.finishRead(rows, req, ctx, fields);
  }

  async count(req: ServiceRequest, ctx: ModelContext): Promise<number> {
    const qb = this.query(ctx).count({ c: '*' });
    applyFilter(qb, req.param(ApiOptions.FILTER), this.filterOpts(req, ctx));
    const r = (await qb) as { c: number | string }[];
    return Number(r[0]?.c ?? 0);
  }

  async findRaw(id: unknown, ctx: ModelContext): Promise<Row | undefined> {
    return (await this.query(ctx).where(this.pk, id as never).first()) as Row | undefined;
  }

  async selectById(id: unknown, req: ServiceRequest, ctx: ModelContext): Promise<Row> {
    const fields = this.readFields(req);
    const row = (await this.query(ctx).select(this.selectColumns(fields)).where(this.pk, id as never).first()) as Row | undefined;
    if (!row) throw new NotFoundException(`Record with identifier '${String(id)}' not found.`);
    return (await this.finishRead([row], req, ctx, fields))[0];
  }

  async selectByIds(ids: unknown[], req: ServiceRequest, ctx: ModelContext): Promise<Row[]> {
    const fields = this.readFields(req);
    const rows = (await this.query(ctx).select(this.selectColumns(fields)).whereIn(this.pk, ids as never[])) as Row[];
    const byId = new Map(rows.map((r) => [String(r[this.pk]), r]));
    const ordered: Row[] = [];
    const missing: number[] = [];
    ids.forEach((id, i) => { const r = byId.get(String(id)); if (r) ordered.push(r); else missing.push(i); });
    if (missing.length) {
      const resource: unknown[] = ids.map((id, i) => byId.has(String(id)) ? { [this.pk]: id } : new NotFoundException(`Record with identifier '${String(id)}' not found.`).toJSON().error);
      throw new BatchException('Batch Error: Not all requested record(s) could be retrieved.', { error: missing, resource });
    }
    return this.finishRead(ordered, req, ctx, fields);
  }

  private async finishRead(rows: Row[], req: ServiceRequest, ctx: ModelContext, fields: string[]): Promise<Row[]> {
    const out: Row[] = [];
    const sel = fields.length && !fields.includes('*') ? fields : undefined;
    for (const r of rows) out.push(await this.format(r, ctx, sel));
    // Eloquent solo selecciona los campos pedidos: si falta la clave de una relación, viene vacía.
    await this.attachRelated(sel ? rows.map((r) => Object.fromEntries(sel.filter((f) => f in r).map((f) => [f, r[f]]))) : rows,
      out, req.param(ApiOptions.RELATED), ctx);
    return out;
  }

  /** Agrega las relaciones pedidas en "related" a cada registro de salida. */
  async attachRelated(rawRows: Row[], outRows: Row[], related: string | undefined, ctx: ModelContext): Promise<void> {
    const names = splitList(related);
    if (!names.length || !rawRows.length) return;
    const wanted = names.includes('*') ? this.relations : names.map((n) => {
      const r = this.relations.find((x) => x.name === n);
      if (!r) throw new BadRequestException(`Requested relationship '${n}' not found for '${this.def.table}'.`);
      return r;
    });
    for (const rel of wanted) {
      const relMeta = SYSTEM_SCHEMA[rel.refTable];
      const relDef = registry.get(rel.refTable) ?? { table: rel.refTable };
      if (rel.type === 'belongs_to') {
        const ids = [...new Set(rawRows.map((r) => r[rel.field]).filter((v) => v != null))];
        const refs = ids.length ? ((await ctx.db(rel.refTable).whereIn(rel.refField, ids as never[])) as Row[]) : [];
        const map = new Map(refs.map((r) => [String(r[rel.refField]), r]));
        for (let i = 0; i < rawRows.length; i++) {
          const ref = map.get(String(rawRows[i][rel.field]));
          outRows[i][rel.name] = ref ? await formatRow(relDef, relMeta, ref, ctx) : null;
        }
      } else if (rel.type === 'has_many') {
        const ids = rawRows.map((r) => r[rel.refField]).filter((v) => v != null);
        const kids = (await ctx.db(rel.refTable).whereIn(rel.field, ids as never[])) as Row[];
        const byParent = groupBy(kids, rel.field);
        for (let i = 0; i < rawRows.length; i++) {
          const mine = byParent.get(String(rawRows[i][rel.refField])) ?? [];
          outRows[i][rel.name] = await Promise.all(mine.map((k) => formatRow(relDef, relMeta, k, ctx)));
        }
      } else if (rel.junction) {
        const j = rel.junction;
        const ids = rawRows.map((r) => r[rel.field]).filter((v) => v != null);
        const links = (await ctx.db(j.table).whereIn(j.field, ids as never[])) as Row[];
        const refIds = [...new Set(links.map((l) => l[j.refField]).filter((v) => v != null))];
        const refs = refIds.length ? ((await ctx.db(rel.refTable).whereIn(rel.refField, refIds as never[])) as Row[]) : [];
        const map = new Map(refs.map((r) => [String(r[rel.refField]), r]));
        const linksByParent = groupBy(links, j.field);
        for (let i = 0; i < rawRows.length; i++) {
          const mine = linksByParent.get(String(rawRows[i][rel.field])) ?? [];
          const seen = new Set<string>();
          const list: Row[] = [];
          for (const l of mine) {
            const key = String(l[j.refField]);
            const ref = map.get(key);
            if (ref && !seen.has(key)) { seen.add(key); list.push(await formatRow(relDef, relMeta, ref, ctx)); }
          }
          outRows[i][rel.name] = list;
        }
      }
    }
  }

  // ------------------------------------------------------------------ escritura

  private relationPayload(rec: Row): { data: Row; rels: [RelationDef, Row[]][] } {
    const data: Row = {};
    const rels: [RelationDef, Row[]][] = [];
    for (const [k, v] of Object.entries(rec)) {
      const rel = this.relations.find((r) => r.name === k);
      if (rel) { if (rel.type === 'has_many' && Array.isArray(v)) rels.push([rel, v as Row[]]); continue; }
      data[k] = v;
    }
    return { data, rels };
  }

  private toDb(data: Row, isCreate: boolean): Row {
    const out: Row = {};
    const fillable = this.def.fillable;
    for (const [k, v] of Object.entries(data)) {
      if (!this.hasCol(k)) continue;
      if (k === this.pk && this.meta.primaryKey.length === 1 && this.pk === 'id') continue;
      if (['created_date', 'last_modified_date', 'created_by_id', 'last_modified_by_id'].includes(k)) continue;
      if (fillable && !fillable.includes(k)) continue;
      const cast = this.def.casts?.[k];
      const col = this.meta.columns.find((c) => c.name === k)!;
      if (cast === 'array') out[k] = v == null ? null : JSON.stringify(v);
      else if (cast === 'encrypted') out[k] = v == null ? null : v; // se cifra en saveRow
      else if (col.type === 'boolean') out[k] = v == null ? v : toBool(v) ? 1 : 0;
      else if (v !== null && typeof v === 'object') out[k] = JSON.stringify(v);
      else out[k] = v;
    }
    void isCreate;
    return out;
  }

  private async validateRequired(data: Row, isCreate: boolean): Promise<void> {
    const req = this.def.required ?? {};
    const errors: Record<string, string[]> = {};
    for (const [field, msg] of Object.entries(req)) {
      const v = data[field];
      const present = isCreate ? v !== undefined && v !== null && v !== '' : !(field in data) || (v !== null && v !== '');
      if (!present) errors[field] = [msg || `The ${field.replace(/_/g, ' ')} field is required.`];
    }
    if (Object.keys(errors).length) throw new ValidationException(errors);
  }

  private async encryptFields(row: Row, ctx: ModelContext): Promise<void> {
    for (const [k, c] of Object.entries(this.def.casts ?? {})) {
      if (c === 'encrypted' && row[k] != null && row[k] !== '') row[k] = encrypt(String(row[k]), ctx.appKey);
    }
  }

  /** Crea un registro con sus relaciones has_many. Devuelve el id. */
  async createOne(rec: Row, ctx: ModelContext, trx: Knex): Promise<unknown> {
    const tctx = { ...ctx, db: trx };
    let { data, rels } = this.relationPayload(rec);
    data = { ...data, ...(this.def.createDefaults ?? {}) };
    await this.validateRequired(data, true);
    await this.def.validate?.(data, { isCreate: true, ctx: tctx });
    if (this.def.beforeSave) data = await this.def.beforeSave(data, { isCreate: true, ctx: tctx });
    const row = this.toDb(data, true);
    if (this.def.pk && this.def.pk !== 'id' && data[this.pk] !== undefined) row[this.pk] = data[this.pk];
    const now = nowString();
    if (this.hasCol('created_date')) row.created_date = now;
    if (this.hasCol('last_modified_date')) row.last_modified_date = now;
    if (this.hasCol('created_by_id') && ctx.session.user) row.created_by_id = ctx.session.user.id;
    await this.encryptFields(row, ctx);
    let id: unknown;
    const keepId = this.pk === 'id' ? explicitIdFor(this.def.table, data) : undefined;
    if (keepId !== undefined) {
      // Importación con "conservar ids" (ver keep-ids.ts).
      row.id = keepId;
      await insertWithId(trx, this.def.table, row);
      id = keepId;
    } else if (this.pk === 'id') {
      const ins = await trx(this.def.table).insert(row, ['id']);
      const first = ins[0] as unknown;
      id = typeof first === 'object' && first !== null ? (first as Row).id : first;
    } else {
      await trx(this.def.table).insert(row);
      id = row[this.pk];
    }
    await this.saveRelations(id, rels, tctx);
    await this.def.afterSave?.(id, { isCreate: true, ctx: tctx });
    return id;
  }

  async updateOne(id: unknown, rec: Row, ctx: ModelContext, trx: Knex): Promise<void> {
    const tctx = { ...ctx, db: trx };
    const existing = await this.findRaw(id, tctx);
    if (!existing) throw new NotFoundException(`Record with identifier '${String(id)}' not found.`);
    let { data, rels } = this.relationPayload(rec);
    await this.validateRequired(data, false);
    await this.def.validate?.(data, { isCreate: false, id, ctx: tctx });
    if (this.def.beforeSave) data = await this.def.beforeSave(data, { isCreate: false, id, ctx: tctx });
    const row = this.toDb(data, false);
    if (Object.keys(row).length) {
      if (this.hasCol('last_modified_date')) row.last_modified_date = nowString();
      if (this.hasCol('last_modified_by_id') && ctx.session.user) row.last_modified_by_id = ctx.session.user.id;
      await this.encryptFields(row, ctx);
      await trx(this.def.table).where(this.pk, id as never).update(row);
    }
    await this.saveRelations(id, rels, tctx);
    await this.def.afterSave?.(id, { isCreate: false, ctx: tctx });
  }

  private async saveRelations(parentId: unknown, rels: [RelationDef, Row[]][], ctx: ModelContext): Promise<void> {
    for (const [rel, kids] of rels) {
      const childMeta = SYSTEM_SCHEMA[rel.refTable];
      const childPk = childMeta.primaryKey[0] ?? 'id';
      const childCols = childMeta.columns.map((c) => c.name);
      const bools = childMeta.columns.filter((c) => c.type === 'boolean').map((c) => c.name);
      for (const kid of kids) {
        const data: Row = {};
        for (const [k, v] of Object.entries(kid)) {
          if (!childCols.includes(k) || k === childPk) continue;
          data[k] = bools.includes(k) ? (v == null ? v : toBool(v) ? 1 : 0) : v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
        }
        const kidId = kid[childPk];
        if (kidId != null && (rel.field in kid) && kid[rel.field] === null) {
          await registry.get(rel.refTable)?.beforeDelete?.(kid, ctx);
          await ctx.db(rel.refTable).where(childPk, kidId as never).delete();
          continue;
        }
        data[rel.field] = parentId;
        await registry.get(rel.refTable)?.validate?.({ ...data, [childPk]: kidId }, { isCreate: kidId == null, id: kidId, ctx });
        const now = nowString();
        if (kidId != null) {
          if (childCols.includes('last_modified_date')) data.last_modified_date = now;
          await ctx.db(rel.refTable).where(childPk, kidId as never).update(data);
        } else {
          if (childCols.includes('created_date')) data.created_date = now;
          if (childCols.includes('last_modified_date')) data.last_modified_date = now;
          await ctx.db(rel.refTable).insert(data);
        }
      }
    }
  }

  /** Ids de los registros que cumplen un filtro (para PATCH/DELETE con filter). */
  async idsByFilter(filter: string, req: ServiceRequest, ctx: ModelContext): Promise<unknown[]> {
    const qb = this.query(ctx).select(this.pk);
    applyFilter(qb, filter, this.filterOpts(req, ctx));
    return ((await qb) as Row[]).map((r) => r[this.pk]);
  }

  /** Borra un registro y devuelve su representación (campos pedidos, por defecto la PK). */
  async deleteOne(id: unknown, req: ServiceRequest, ctx: ModelContext, trx: Knex): Promise<Row> {
    const tctx = { ...ctx, db: trx };
    const existing = await this.findRaw(id, tctx);
    if (!existing) throw new NotFoundException(`Record with identifier '${String(id)}' not found.`);
    await this.def.beforeDelete?.(existing, tctx);
    const [out] = await this.writeResult([id], req, tctx, false);
    await trx(this.def.table).where(this.pk, id as never).delete();
    await this.def.afterDelete?.(existing, tctx);
    return out;
  }

  /** Arma la respuesta de una escritura: campos pedidos (por defecto la PK) y relaciones. */
  async writeResult(ids: unknown[], req: ServiceRequest, ctx: ModelContext, withAppends: boolean): Promise<Row[]> {
    const fields = splitList(req.param(ApiOptions.FIELDS));
    const wantFields = fields.length ? fields : [this.pk];
    const rows = (await this.query(ctx).whereIn(this.pk, ids as never[])) as Row[];
    const byId = new Map(rows.map((r) => [String(r[this.pk]), r]));
    const raws = ids.map((id) => byId.get(String(id)) ?? { [this.pk]: id });
    const out: Row[] = [];
    // Con fields explícito Eloquent también agrega los atributos calculados ($appends).
    for (const r of raws) out.push(await this.format(r, ctx, wantFields.includes('*') ? undefined : wantFields, withAppends || fields.length > 0));
    await this.attachRelated(raws, out, req.param(ApiOptions.RELATED), ctx);
    return out;
  }

  /** Ejecuta una operación por registro con la semántica de lote de DreamFactory (continue / rollback). */
  async batch<T>(items: T[], req: ServiceRequest, ctx: ModelContext, verb: string, fn: (item: T, trx: Knex) => Promise<unknown>): Promise<unknown[]> {
    const rollback = req.paramBool(ApiOptions.ROLLBACK, false);
    const cont = req.paramBool(ApiOptions.CONTINUE, false);
    const results: unknown[] = [];
    const errors: number[] = [];
    const run = async (trx: Knex) => {
      for (let i = 0; i < items.length; i++) {
        try {
          results.push(await fn(items[i], trx));
        } catch (e) {
          errors.push(i);
          results.push(errorEntry(e));
          if (rollback || !cont) break;
        }
      }
      if (errors.length && rollback) throw new RollbackSignal();
    };
    try {
      if (rollback) await ctx.db.transaction(async (trx) => run(trx));
      else await run(ctx.db);
    } catch (e) {
      if (!(e instanceof RollbackSignal)) throw e;
    }
    if (errors.length) {
      const msg = rollback
        ? `Batch Error: All requested changes were rolled back.`
        : `Batch Error: Not all requested records could be ${verb}.`;
      throw new BatchException(msg, { error: errors, resource: results });
    }
    return results;
  }
}

class RollbackSignal extends Error {}

function errorEntry(e: unknown): unknown {
  const r = toRestException(e);
  if (r.code !== r.statusCode && typeof r.code === 'string') return { code: r.code, message: r.message };
  return r.toJSON().error;
}

export function toBool(v: unknown): boolean {
  if (typeof v === 'string') return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
  return !!v;
}

export async function formatRow(def: ModelDef, meta: TableMeta, row: Row, ctx: ModelContext, fields?: string[], withAppends = true): Promise<Row> {
  const out: Row = {};
  const hidden = new Set(def.hidden ?? []);
  for (const col of meta.columns) {
    if (!(col.name in row)) continue;
    if (hidden.has(col.name)) continue;
    if (fields && !fields.includes(col.name)) continue;
    let v = row[col.name];
    const cast = def.casts?.[col.name];
    if (v != null) {
      if (cast === 'array') { try { v = typeof v === 'string' ? JSON.parse(v) : v; } catch { /* deja texto */ } }
      else if (cast === 'encrypted') { try { v = decrypt(String(v), ctx.appKey); } catch { /* valor sin cifrar */ } }
      else if (col.type === 'boolean' || cast === 'boolean') v = toBool(v);
      else if (col.type === 'integer') v = Number(v);
      else if (col.type === 'datetime' && v instanceof Date) v = nowString(v);
    }
    out[col.name] = v;
  }
  let result = def.afterRead ? def.afterRead(out, ctx) : out;
  if (withAppends && def.appends) {
    // Como en Eloquent, los atributos calculados solo ven las columnas seleccionadas (fields).
    const seen = fields ? Object.fromEntries(Object.entries(row).filter(([k]) => fields.includes(k))) : row;
    for (const [k, fn] of Object.entries(def.appends)) result[k] = await fn(seen, ctx);
  }
  if (fields) {
    // Mismo orden que pidió el cliente (como el select de Eloquent) y después los atributos agregados.
    const ordered: Row = {};
    for (const f of fields) if (f in result && !(def.appends && f in def.appends)) ordered[f] = result[f];
    for (const k of Object.keys(def.appends ?? {})) if (k in result) ordered[k] = result[k];
    result = ordered;
  }
  return result;
}

export function isRestException(e: unknown): e is RestException { return e instanceof RestException; }

/** Agrupa filas por el valor (como texto) de una columna, conservando el orden en que llegaron. */
function groupBy(rows: Row[], field: string): Map<string, Row[]> {
  const out = new Map<string, Row[]>();
  for (const row of rows) {
    const k = String(row[field]);
    const list = out.get(k);
    if (list) list.push(row); else out.set(k, [row]);
  }
  return out;
}
