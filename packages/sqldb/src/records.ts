import {
  ApiOptions, BadRequestException, BatchException, NotFoundException, applyFilter, toRestException,
  type Knex, type Row, type ServiceRequest, type SessionContext,
} from '@openfactory/core';
import type { SqlConnection } from './connection.ts';
import type { FieldSchema, RelationSchema, TableSchema } from './types.ts';
import { FLOAT_TYPES, INTEGER_TYPES, STRING_INT_TYPES, TIMESTAMP_AUTO } from './types.ts';
import { formatDate } from './drivers/common.ts';

/**
 * Lectura y escritura de registros de una tabla con la semántica de BaseDbTableResource:
 * fields, related, filter/params, ids, orden, paginación, lotes con continue/rollback.
 */

export function splitList(v: string | undefined | null): string[] {
  return String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** print_r() de PHP para un registro (DreamFactory lo usa en algunos mensajes). */
export function printR(v: unknown, indent = 0): string {
  if (v === null || typeof v !== 'object') {
    if (v === true) return '1';
    if (v === false || v === null || v === undefined) return '';
    return String(v);
  }
  const pad = ' '.repeat(indent);
  const lines = Object.entries(v as Row).map(([k, x]) => `${pad}    [${k}] => ${printR(x, indent + 8)}${x && typeof x === 'object' ? '\n' : ''}`);
  return `Array\n${pad}(\n${lines.join('\n')}\n${pad})\n`;
}

export class TableAccess {
  readonly pk: string[];
  private fieldMap: Map<string, FieldSchema>;

  constructor(readonly conn: SqlConnection, readonly table: TableSchema, private session: SessionContext) {
    this.pk = table.primary_key.length ? table.primary_key : table.field.length ? [table.field[0].name] : [];
    this.fieldMap = new Map(table.field.map((f) => [f.name, f]));
  }

  get db(): Knex { return this.conn.db; }
  private get native(): boolean { return this.conn.driver.nativeBoolean; }
  field(name: string): FieldSchema | undefined { return this.fieldMap.get(name); }
  private qb(trx?: Knex): Knex.QueryBuilder { return (trx ?? this.db)(this.table.name); }

  // ---------------------------------------------------------------- formato

  /** Valor leído de la BD al tipo que devuelve DreamFactory (toPhpType). */
  outValue(f: FieldSchema | undefined, v: unknown): unknown {
    if (v === null || v === undefined || !f) return v ?? null;
    if (Buffer.isBuffer(v)) {
      if (f.type === 'boolean') return v[0] === 1;
      // Clientes que entregan los BLOB de texto como bytes (Firebird).
      if (['text', 'string', 'json', 'jsonb'].includes(f.type)) return v.toString('utf8');
      return v.toString('base64');
    }
    if (f.type === 'boolean') return typeof v === 'boolean' ? v : ['1', 't', 'true'].includes(String(v).toLowerCase());
    if (INTEGER_TYPES.has(f.type)) { const n = Number(v); return Number.isNaN(n) ? v : n; }
    if (STRING_INT_TYPES.has(f.type)) return String(v);
    if (FLOAT_TYPES.has(f.type)) { const n = Number(v); return Number.isNaN(n) ? v : n; }
    if ((f.type === 'json' || f.type === 'jsonb') && typeof v === 'object') return JSON.stringify(v);
    if (v instanceof Date) return formatDate(v, f.type);
    // Motores que guardan fecha y hora juntas (Oracle DATE) o que entregan la hora con fecha.
    if (typeof v === 'string' && f.type === 'date' && /^\d{4}-\d{2}-\d{2}[ T]00:00:00/.test(v)) return v.slice(0, 10);
    if (typeof v === 'string' && f.type === 'time' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(v)) return v.slice(11, 19);
    return v;
  }

  /** Valor entrante al formato que acepta el motor. */
  inValue(f: FieldSchema, v: unknown): unknown {
    if (v === null || v === undefined) return null;
    if (f.type === 'boolean') {
      const b = typeof v === 'string' ? ['1', 'true', 'yes', 'on', 't'].includes(v.toLowerCase()) : !!v;
      return this.native ? b : b ? 1 : 0;
    }
    if (typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v)) return JSON.stringify(v);
    return v;
  }

  formatRow(row: Row, fields?: string[]): Row {
    const out: Row = {};
    const names = fields && fields.length && !fields.includes('*') ? fields : this.table.field.map((f) => f.name);
    for (const n of names) if (n in row) out[n] = this.outValue(this.field(n), row[n]);
    return out;
  }

  // ---------------------------------------------------------------- lectura

  private requestedFields(req: ServiceRequest, def: 'all' | 'pk'): string[] {
    const f = splitList(req.param(ApiOptions.FIELDS));
    if (f.length) return f.includes('*') ? ['*'] : f.filter((x) => this.fieldMap.has(x));
    return def === 'all' ? ['*'] : [...this.pk];
  }

  private selectList(fields: string[]): string[] | '*' {
    if (fields.includes('*')) return '*';
    const s = new Set([...fields, ...this.pk]);
    return [...s].filter((x) => this.fieldMap.has(x));
  }

  filterOptions(req: ServiceRequest) {
    const p = (req.payload as Row | undefined)?.params;
    const params = p && typeof p === 'object' && !Array.isArray(p) ? (p as Row) : undefined;
    return {
      columns: this.table.field.map((f) => f.name),
      booleans: this.table.field.filter((f) => f.type === 'boolean').map((f) => f.name),
      replaceLookups: (v: string) => this.session.replaceLookups(v, true),
      params,
      booleanAsInt: !this.native,
    };
  }

  private applyOrder(qb: Knex.QueryBuilder, order: string | undefined): void {
    for (const part of splitList(order)) {
      const [col, dirRaw] = part.split(/\s+/);
      if (!this.fieldMap.has(col)) throw new BadRequestException(`Invalid order by clause in request: '${part}'`);
      qb.orderBy(col, (dirRaw ?? 'asc').toLowerCase() === 'desc' ? 'desc' : 'asc');
    }
  }

  private whereId(qb: Knex.QueryBuilder, id: unknown, idField?: string[]): Knex.QueryBuilder {
    const fields = idField ?? this.pk;
    if (fields.length === 1) return qb.where(fields[0], this.inValue(this.field(fields[0])!, id) as never);
    const parts = String(id).split(',');
    fields.forEach((f, i) => qb.where(f, parts[i] as never));
    return qb;
  }

  idFields(req: ServiceRequest): string[] {
    const f = splitList(req.param(ApiOptions.ID_FIELD));
    return f.length ? f : this.pk;
  }

  async count(req: ServiceRequest): Promise<number> {
    const qb = this.qb().count({ c: '*' });
    applyFilter(qb, req.param(ApiOptions.FILTER), this.filterOptions(req));
    const r = (await qb) as { c: number | string }[];
    return Number(r[0]?.c ?? 0);
  }

  async list(req: ServiceRequest): Promise<{ rows: Row[]; meta: Row }> {
    const fields = this.requestedFields(req, 'all');
    const qb = this.qb().select(this.selectList(fields));
    applyFilter(qb, req.param(ApiOptions.FILTER), this.filterOptions(req));
    const order = req.param(ApiOptions.ORDER);
    if (order) this.applyOrder(qb, order);
    const max = this.conn.maxRecords;
    let limit = req.paramInt(ApiOptions.LIMIT, 0)!;
    if (limit < 1 || limit > max) limit = max;
    const offset = Math.max(0, req.paramInt(ApiOptions.OFFSET, 0)!);
    qb.limit(limit);
    if (offset) qb.offset(offset);
    if (!order && this.pk.length && this.conn.driver.name !== 'sqlite') qb.orderBy(this.pk[0]);
    const raw = (await qb) as Row[];
    const rows = raw.map((r) => this.formatRow(r, fields));
    await this.attachRelated(raw, rows, req.param(ApiOptions.RELATED));
    const meta: Row = {};
    if (req.paramBool(ApiOptions.INCLUDE_COUNT)) {
      meta.count = await this.count(req);
      if (Number(meta.count) > offset + limit) meta.next = offset + limit;
    }
    return { rows, meta };
  }

  async byId(id: unknown, req: ServiceRequest): Promise<Row> {
    const fields = this.requestedFields(req, 'all');
    const idf = this.idFields(req);
    const raw = (await this.whereId(this.qb().select(this.selectList([...fields, ...idf])), id, idf).first()) as Row | undefined;
    if (!raw) throw new NotFoundException(`Record with identifier '${String(id)}' not found.`);
    const [row] = [this.formatRow(raw, fields)];
    await this.attachRelated([raw], [row], req.param(ApiOptions.RELATED));
    return row;
  }

  async byIds(ids: unknown[], req: ServiceRequest): Promise<Row[]> {
    const fields = this.requestedFields(req, 'all');
    const idf = this.idFields(req);
    if (idf.length !== 1) return Promise.all(ids.map((id) => this.byId(id, req)));
    const k = idf[0];
    const raw = (await this.qb().select(this.selectList([...fields, k])).whereIn(k, ids.map((i) => this.inValue(this.field(k)!, i)) as never[])) as Row[];
    const map = new Map(raw.map((r) => [String(this.outValue(this.field(k), r[k])), r]));
    const missing: number[] = [];
    ids.forEach((id, i) => { if (!map.has(String(id))) missing.push(i); });
    if (missing.length) {
      const resource = ids.map((id) => (map.has(String(id)) ? { [k]: this.outValue(this.field(k), map.get(String(id))![k]) } : new NotFoundException(`Record with identifier '${String(id)}' not found.`).toJSON().error));
      throw new BatchException('Batch Error: Not all requested records could be retrieved.', { error: missing, resource });
    }
    const ordered = ids.map((id) => map.get(String(id))!);
    const rows = ordered.map((r) => this.formatRow(r, fields));
    await this.attachRelated(ordered, rows, req.param(ApiOptions.RELATED));
    return rows;
  }

  // ---------------------------------------------------------------- relaciones

  private async relatedAccess(rel: RelationSchema): Promise<TableAccess> {
    return new TableAccess(this.conn, await this.conn.schema.describe(rel.ref_table), this.session);
  }

  /** Agrega las relaciones pedidas; DreamFactory ignora en silencio las que no existen. */
  async attachRelated(raw: Row[], out: Row[], related: string | undefined, trx?: Knex): Promise<void> {
    const names = splitList(related);
    if (!names.length || !raw.length) return;
    const wanted = names.includes('*') ? this.table.related : this.table.related.filter((r) => names.includes(r.name) || (r.alias && names.includes(r.alias)));
    const db = trx ?? this.db;
    for (const rel of wanted) {
      const ref = await this.relatedAccess(rel);
      const key = rel.alias ?? rel.name;
      if (rel.type === 'belongs_to') {
        const vals = [...new Set(raw.map((r) => r[rel.field]).filter((v) => v != null))];
        const refs = vals.length ? ((await db(rel.ref_table).whereIn(rel.ref_field, vals as never[])) as Row[]) : [];
        const map = new Map(refs.map((r) => [String(r[rel.ref_field]), r]));
        raw.forEach((r, i) => { const m = map.get(String(r[rel.field])); out[i][key] = m ? ref.formatRow(m) : null; });
      } else if (rel.type === 'has_many' || rel.type === 'has_one') {
        const vals = [...new Set(raw.map((r) => r[rel.field]).filter((v) => v != null))];
        const kids = vals.length ? ((await db(rel.ref_table).whereIn(rel.ref_field, vals as never[])) as Row[]) : [];
        // Agrupar una vez por llave: O(padres + hijos) en lugar de recorrer todos los hijos por cada padre.
        const byParent = groupBy(kids, rel.ref_field);
        raw.forEach((r, i) => {
          const mine = byParent.get(String(r[rel.field])) ?? [];
          out[i][key] = rel.type === 'has_one' ? (mine.length ? ref.formatRow(mine[0]) : null) : mine.map((k) => ref.formatRow(k));
        });
      } else if (rel.type === 'many_many' && rel.junction_table) {
        const vals = [...new Set(raw.map((r) => r[rel.field]).filter((v) => v != null))];
        const links = vals.length ? ((await db(rel.junction_table).whereIn(rel.junction_field!, vals as never[])) as Row[]) : [];
        const refIds = [...new Set(links.map((l) => l[rel.junction_ref_field!]).filter((v) => v != null))];
        const refs = refIds.length ? ((await db(rel.ref_table).whereIn(rel.ref_field, refIds as never[])) as Row[]) : [];
        const map = new Map(refs.map((r) => [String(r[rel.ref_field]), r]));
        const linksByParent = groupBy(links, rel.junction_field!);
        raw.forEach((r, i) => {
          const seen = new Set<string>();
          const list: Row[] = [];
          for (const l of linksByParent.get(String(r[rel.field])) ?? []) {
            const kId = String(l[rel.junction_ref_field!]);
            const m = map.get(kId);
            if (m && !seen.has(kId)) { seen.add(kId); list.push(ref.formatRow(m)); }
          }
          out[i][key] = list;
        });
      }
    }
  }

  // ---------------------------------------------------------------- escritura

  private now(trx: Knex): unknown {
    if (this.conn.driver.now) return this.conn.driver.now(trx);
    return this.conn.driver.name === 'sqlite' ? trx.raw("datetime('now')") : trx.fn.now();
  }

  /** Separa columnas y relaciones de un registro entrante y valida los requeridos. */
  private prepare(rec: Row, isCreate: boolean, trx: Knex): { data: Row; rels: [RelationSchema, unknown][] } {
    const data: Row = {};
    const rels: [RelationSchema, unknown][] = [];
    for (const [k, v] of Object.entries(rec ?? {})) {
      const f = this.field(k);
      if (f) {
        if (f.auto_increment && isCreate && (v === null || v === '')) continue;
        if (TIMESTAMP_AUTO.has(f.type) || f.type === 'user_id_on_create' || f.type === 'user_id_on_update') continue;
        if (f.is_virtual) continue;
        data[k] = this.inValue(f, v);
        continue;
      }
      const rel = this.table.related.find((r) => r.name === k || r.alias === k);
      if (rel) rels.push([rel, v]);
    }
    for (const f of this.table.field) {
      if (isCreate) {
        if (f.required && (data[f.name] === undefined || data[f.name] === null)) {
          // belongs_to anidado puede completar la llave.
          if (f.is_foreign_key && rels.some(([r]) => r.type === 'belongs_to' && r.field === f.name)) continue;
          throw new BadRequestException(`Required field '${f.name}' can not be NULL.`);
        }
        if (f.type === 'timestamp_on_create' || f.type === 'timestamp_on_update') data[f.name] = this.now(trx);
        if ((f.type === 'user_id_on_create' || f.type === 'user_id_on_update' || f.type === 'user_id') && this.session.user && data[f.name] === undefined) data[f.name] = this.session.user.id;
      } else {
        if (f.name in data && data[f.name] === null && !f.allow_null) throw new BadRequestException(`Required field '${f.name}' can not be NULL.`);
        if (f.type === 'timestamp_on_update') data[f.name] = this.now(trx);
        if (f.type === 'user_id_on_update' && this.session.user) data[f.name] = this.session.user.id;
      }
    }
    return { data, rels };
  }

  private async insertRow(trx: Knex, data: Row): Promise<unknown> {
    const pk = this.pk[0];
    if (this.pk.length === 1 && data[pk] !== undefined && data[pk] !== null) {
      await trx(this.table.name).insert(data);
      return data[pk];
    }
    if (this.conn.driver.name === 'pgsql' || (this.conn.driver.insertReturning && this.pk.length)) {
      const r = (await trx(this.table.name).insert(data, this.pk.length ? this.pk : ['*'])) as Row[];
      return this.pk.length === 1 ? r[0]?.[pk] : this.pk.map((k) => r[0]?.[k]).join(',');
    }
    const r = (await trx(this.table.name).insert(data)) as unknown[];
    return this.pk.length > 1 ? this.pk.map((k) => data[k]).join(',') : r[0];
  }

  async createOne(rec: Row, trx: Knex): Promise<unknown> {
    // belongs_to anidados: se crean (o actualizan) antes para tener la llave.
    const { data, rels } = this.prepare(rec, true, trx);
    for (const [rel, v] of rels) {
      if (rel.type !== 'belongs_to' || !v || typeof v !== 'object') continue;
      const ref = await this.relatedAccess(rel);
      const refId = await ref.upsertParent(v as Row, trx);
      data[rel.field] = refId;
    }
    const id = await this.insertRow(trx, data);
    await this.saveChildren(id, rels, trx);
    return id;
  }

  /** Para belongs_to anidado: actualiza si trae llave y existe, si no lo crea. Devuelve la llave. */
  async upsertParent(rec: Row, trx: Knex): Promise<unknown> {
    const pk = this.pk[0];
    const id = rec[pk];
    if (id != null && (await this.whereId(this.qb(trx), id).first())) {
      const { [pk]: _drop, ...rest } = rec;
      if (Object.keys(rest).length) await this.updateOne(id, rest, trx);
      return id;
    }
    return this.createOne(rec, trx);
  }

  async updateOne(id: unknown, rec: Row, trx: Knex): Promise<void> {
    const exists = await this.whereId(this.qb(trx).select(this.pk), id).first();
    if (!exists) throw new NotFoundException(`Record with identifier '${String(id)}' not found.`);
    const { data, rels } = this.prepare(rec, false, trx);
    for (const k of this.pk) delete data[k];
    for (const [rel, v] of rels) {
      if (rel.type !== 'belongs_to' || !v || typeof v !== 'object') continue;
      const ref = await this.relatedAccess(rel);
      data[rel.field] = await ref.upsertParent(v as Row, trx);
    }
    if (Object.keys(data).length) await this.whereId(this.qb(trx), id).update(data);
    const parent = this.pk.length === 1 ? id : id;
    await this.saveChildren(parent, rels, trx);
  }

  private async parentValue(id: unknown, field: string, trx: Knex): Promise<unknown> {
    if (this.pk.length === 1 && this.pk[0] === field) return id;
    const r = await this.whereId(this.qb(trx).select(field), id).first();
    return r?.[field];
  }

  /** has_many y many_many anidados: crea, actualiza o desvincula los hijos. */
  private async saveChildren(id: unknown, rels: [RelationSchema, unknown][], trx: Knex): Promise<void> {
    for (const [rel, v] of rels) {
      if (!Array.isArray(v)) continue;
      const ref = await this.relatedAccess(rel);
      const refPk = ref.pk[0];
      const parentVal = await this.parentValue(id, rel.field, trx);
      if (rel.type === 'has_many') {
        for (const kid of v as Row[]) {
          const kidId = kid[refPk];
          if (kidId != null && (rel.ref_field in kid) && kid[rel.ref_field] === null) {
            // Desvincular: si la llave no admite nulos se borra el hijo.
            const f = ref.field(rel.ref_field);
            if (f?.allow_null) await ref.whereId(ref.qb(trx), kidId).update({ [rel.ref_field]: null });
            else await ref.whereId(ref.qb(trx), kidId).delete();
            continue;
          }
          const data = { ...kid, [rel.ref_field]: parentVal };
          if (kidId != null && (await ref.whereId(ref.qb(trx).select(refPk), kidId).first())) {
            const { [refPk]: _x, ...rest } = data;
            await ref.updateOne(kidId, rest, trx);
          } else await ref.createOne(data, trx);
        }
      } else if (rel.type === 'many_many' && rel.junction_table) {
        for (const item of v as Row[]) {
          let refId = item[rel.ref_field];
          if (refId == null || !(await trx(rel.ref_table).where(rel.ref_field, refId as never).first())) {
            refId = await ref.createOne(item, trx);
            if (rel.ref_field !== refPk) refId = (await ref.whereId(ref.qb(trx).select(rel.ref_field), refId).first())?.[rel.ref_field];
          } else {
            const { [refPk]: _x, ...rest } = item;
            if (Object.keys(rest).length) await ref.updateOne(item[refPk] ?? refId, rest, trx);
          }
          const link = { [rel.junction_field!]: parentVal, [rel.junction_ref_field!]: refId };
          const exists = await trx(rel.junction_table).where(link).first();
          if (!exists) await trx(rel.junction_table).insert(link);
        }
      }
    }
  }

  async deleteOne(id: unknown, trx: Knex): Promise<void> {
    if (this.conn.driver.noRowCount) {
      if (!(await this.whereId(this.qb(trx).select(this.pk), id).first())) throw new NotFoundException(`Record with identifier '${String(id)}' not found.`);
      await this.whereId(this.qb(trx), id).delete();
      return;
    }
    const n = await this.whereId(this.qb(trx), id).delete();
    if (!n) throw new NotFoundException(`Record with identifier '${String(id)}' not found.`);
  }

  async idsByFilter(req: ServiceRequest, filter: string | null): Promise<unknown[]> {
    const qb = this.qb().select(this.pk);
    if (filter) applyFilter(qb, filter, this.filterOptions(req));
    const rows = (await qb) as Row[];
    return rows.map((r) => (this.pk.length === 1 ? this.outValue(this.field(this.pk[0]), r[this.pk[0]]) : this.pk.map((k) => r[k]).join(',')));
  }

  /** Respuesta de una escritura: campos pedidos (por defecto la PK) y relaciones. */
  async result(id: unknown, req: ServiceRequest, trx: Knex, deleted?: Row): Promise<Row> {
    const fields = this.requestedFields(req, 'pk');
    if (deleted) return this.formatRow(deleted, fields);
    const raw = (await this.whereId(this.qb(trx).select(this.selectList(fields)), id).first()) as Row | undefined;
    if (!raw) return this.pk.length === 1 ? { [this.pk[0]]: id } : {};
    const row = this.formatRow(raw, fields);
    await this.attachRelated([raw], [row], req.param(ApiOptions.RELATED), trx);
    return row;
  }

  async rawById(id: unknown, req: ServiceRequest, trx: Knex): Promise<Row | undefined> {
    const fields = this.requestedFields(req, 'pk');
    return (await this.whereId(this.qb(trx).select(this.selectList(fields)), id).first()) as Row | undefined;
  }

  /** Lote con la semántica de DreamFactory: se detiene en el primer error salvo continue; rollback deshace todo. */
  async batch<T>(items: T[], req: ServiceRequest, verb: string, fn: (item: T, index: number, trx: Knex) => Promise<Row>): Promise<Row[]> {
    const rollback = req.paramBool(ApiOptions.ROLLBACK, false);
    const cont = req.paramBool(ApiOptions.CONTINUE, false);
    const results: unknown[] = [];
    const errors: number[] = [];
    const loop = async (exec: (i: number) => Promise<Row>) => {
      for (let i = 0; i < items.length; i++) {
        try {
          results.push(await exec(i));
        } catch (e) {
          errors.push(i);
          const r = toRestException(e);
          results.push(typeof r.code === 'string' && r.code !== String(r.statusCode) ? { code: r.code, message: r.message } : r.toJSON().error);
          if (rollback || !cont) break;
        }
      }
    };
    if (rollback) {
      try {
        await this.db.transaction(async (trx) => {
          await loop((i) => fn(items[i], i, trx));
          if (errors.length) throw ROLLBACK;
        });
      } catch (e) {
        if (e !== ROLLBACK) throw e;
      }
    } else {
      // Sin rollback cada registro va en su propia transacción (con sus relaciones anidadas).
      await loop((i) => this.db.transaction((trx) => fn(items[i], i, trx)));
    }
    if (errors.length) {
      let msg = `Batch Error: Not all requested records could be ${verb}.`;
      if (rollback) msg += ' All changes rolled back.';
      throw new BatchException(msg, { error: errors, resource: results });
    }
    return results as Row[];
  }

  /** Describe por adelantado las tablas relacionadas (SQLite tiene una sola conexión y no puede hacerlo dentro de una transacción). */
  async warm(): Promise<void> {
    const seen = new Set<string>([this.table.name]);
    const queue = [...this.table.related];
    while (queue.length) {
      const r = queue.shift()!;
      for (const t of [r.ref_table, r.junction_table]) {
        if (!t || seen.has(t)) continue;
        seen.add(t);
        const s = await this.conn.schema.describe(t).catch(() => null);
        if (s) queue.push(...s.related);
      }
    }
  }
}

const ROLLBACK = new Error('rollback');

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
