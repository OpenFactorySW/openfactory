import {
  ApiOptions, BadRequestException, BaseRestResource, ServiceResponse, SystemModel, clusterPublish, clusterSubscribe,
  type HandlerContext, type Row,
} from '@openfactory/core';
import { SystemResource, WRAPPER, WRAPPER_MSG } from '../resource.ts';
import { serviceDoc } from '../api-docs.ts';

/**
 * Scripts de eventos (EventScript de df-script) y mapa de eventos (system/event de df-system).
 * La ejecución de los scripts vive en @openfactory/script, que se suscribe a los cambios.
 */

type ScriptListener = (name: string) => void;
const listeners: ScriptListener[] = [];
/** Avisa cuando un script de evento se crea, cambia o se borra (para limpiar cachés). */
export function onEventScriptChange(fn: ScriptListener): void { listeners.push(fn); }
function changedLocal(name: string): void { for (const l of listeners) l(name); }
function changed(name: unknown): void { changedLocal(String(name)); clusterPublish('event-script-change', String(name)); }
// Cambios hechos por otro proceso del modo cluster.
clusterSubscribe('event-script-change', (name) => changedLocal(String(name)));

type ScriptValidator = (type: string, content: string, config: Row) => Promise<void>;
const validators: ScriptValidator[] = [];
/** Revisa un script antes de guardarlo (los motores compilados lo compilan y devuelven el error). */
export function onEventScriptValidate(fn: ScriptValidator): void { validators.push(fn); }

export const eventScriptModel = new SystemModel({
  table: 'event_script',
  pk: 'name',
  casts: { is_active: 'boolean', allow_event_modification: 'boolean', storage_service_id: 'integer' },
  required: { name: '', type: '' },
  async beforeSave(rec, op) {
    if (!validators.length || (rec.type === undefined && rec.content === undefined)) return rec;
    let { type, content } = rec;
    if ((type === undefined || content === undefined) && !op.isCreate) {
      const old = (await op.ctx.db('event_script').where('name', op.id as string).first()) as Row | undefined;
      type ??= old?.type;
      content ??= old?.content;
    }
    if (typeof type === 'string' && typeof content === 'string' && content.trim()) {
      for (const v of validators) await v(type, content, (rec.config ?? {}) as Row);
    }
    return rec;
  },
  afterSave(id) { changed(id); },
  afterDelete(row) { changed(row.name); },
});

/** system/event_script: POST sobre un nombre crea (201) o actualiza (200) ese script. */
export class EventScriptResource extends SystemResource {
  readonly model = eventScriptModel;

  protected async handlePOST(): Promise<unknown> {
    if (!this.id) return super.handlePOST();
    const payload = this.request.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !Object.keys(payload).length) {
      throw new BadRequestException('No record(s) detected in request.' + WRAPPER_MSG);
    }
    // El nombre sale de la ruta si el cuerpo no lo trae (DreamFactory falla con un error de BD).
    const rec: Row = { ...(payload as Row), name: (payload as Row).name ?? this.id };
    const ctx = this.mctx();
    const exists = await ctx.db('event_script').where('name', this.id).first() as Row | undefined;
    // Compila antes de abrir la transacción (Go y Rust pueden tardar); beforeSave luego usa la caché.
    const type = rec.type ?? exists?.type;
    const content = rec.content ?? exists?.content;
    if (typeof type === 'string' && typeof content === 'string' && content.trim()) {
      for (const v of validators) await v(type, content, (rec.config ?? {}) as Row);
    }
    if (!exists) {
      const id = await ctx.db.transaction((trx) => this.model.createOne(rec, ctx, trx));
      const [out] = await this.model.writeResult([id], this.request, ctx, false);
      return new ServiceResponse(out, 201);
    }
    await ctx.db.transaction((trx) => this.model.updateOne(this.id, rec, ctx, trx));
    const [out] = await this.model.writeResult([rec.name ?? this.id], this.request, ctx, false);
    return out;
  }
}

interface EventEntry { type: string; endpoints: string[]; parameter: Record<string, string[]> | null }

/** parseSwaggerEvents de df-core: eventos a partir de las rutas del documento OpenAPI del servicio. */
export function parseSwaggerEvents(service: string, doc: Row, access: string[]): Record<string, EventEntry> {
  const events: Record<string, EventEntry> = {};
  const paths = (doc.paths ?? {}) as Record<string, Record<string, unknown>>;
  for (const [rawPath, api] of Object.entries(paths)) {
    const apiEvents: string[] = [];
    const apiParameters: Record<string, string[]> = {};
    let pathParameters: Row[] = [];
    const path = rawPath.replace(/^\/+|\/+$/g, '');
    const eventPath = path ? `${service}.${path.replace(/\//g, '.')}` : service;
    const replacePos = path.indexOf('{');
    for (const [key, operation] of Object.entries(api ?? {})) {
      if (key === 'parameters') { pathParameters = (operation as Row[]) ?? []; continue; }
      const ev = `${eventPath}.${key.toLowerCase()}`;
      if (apiEvents.includes(ev)) continue;
      apiEvents.push(ev);
      let parameters = ((operation as Row)?.parameters ?? []) as Row[];
      if (pathParameters.length) parameters = [...pathParameters, ...parameters];
      for (const p of parameters) {
        if (!p || p.in !== 'path') continue;
        const name = String(p.name ?? '');
        let options = (p.enum ?? p.options) as string[] | undefined;
        if ((!options || !options.length) && access.length && replacePos !== -1) {
          const first = path.slice(replacePos + 1).split('}')[0];
          if (name !== first) continue;
          options = [];
          for (const a of access) {
            const ap = a.replace(/[/*]+$/, '');
            if (ap && ap.length > replacePos && ap.slice(0, replacePos) === path.slice(0, replacePos)) {
              let option = ap.slice(replacePos);
              if (option.includes('/')) option = option.slice(0, option.indexOf('/'));
              options.push(option);
            }
          }
        }
        if (options && options.length) apiParameters[name] = [...new Set(options)];
      }
    }
    events[eventPath] = { type: 'api', endpoints: apiEvents, parameter: Object.keys(apiParameters).length ? apiParameters : null };
  }
  return Object.fromEntries(Object.entries(events).sort(([a], [b]) => naturalCompare(a, b)));
}

/** ksort(SORT_NATURAL) de PHP para claves de eventos. */
function naturalCompare(a: string, b: string): number {
  const re = /(\d+)|(\D+)/g;
  const pa = a.match(re) ?? [];
  const pb = b.match(re) ?? [];
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const x = pa[i], y = pb[i];
    if (/^\d/.test(x) && /^\d/.test(y)) { const d = Number(x) - Number(y); if (d) return d; continue; }
    if (x !== y) return x < y ? -1 : 1;
  }
  return pa.length - pb.length;
}

function allowsServiceAccess(ctx: HandlerContext, service: string): boolean {
  const s = ctx.session;
  if (s.isSysAdmin) return true;
  for (const a of s.role?.services ?? []) {
    if ((a.service ?? '').toLowerCase() === service.toLowerCase() && a.verb_mask) return true;
    if (!a.service && a.verb_mask) return true;
  }
  return false;
}

/** Mapa de eventos de un servicio: rutas de su OpenAPI y valores conocidos de sus parámetros. */
export async function serviceEventMap(ctx: HandlerContext, row: Row): Promise<Record<string, EventEntry>> {
  const doc = await serviceDoc(row, ctx);
  let access: string[] = [];
  try {
    const svc = await ctx.platform.services.getService(String(row.name), ctx);
    access = (await svc.accessList?.(ctx)) ?? [];
  } catch { /* servicio mal configurado: sin valores para los parámetros */ }
  return parseSwaggerEvents(String(row.name), doc as Row, access);
}

/** system/event: eventos por servicio; con scriptable agrega pre_process, post_process y queued. */
export class EventResource extends BaseRestResource {
  protected async handleGET(): Promise<unknown> {
    const scriptable = this.request.paramBool('scriptable');
    const only = this.request.param('service');
    let rows = (await this.ctx.db('service').select('id', 'name', 'label', 'description', 'type').orderBy('name')) as Row[];
    if (only) {
      rows = rows.filter((r) => String(r.name).toLowerCase() === only.toLowerCase());
    }
    const map: Record<string, Record<string, EventEntry>> = {};
    const all: string[] = [];
    for (const row of rows) {
      if (!allowsServiceAccess(this.ctx, String(row.name))) continue;
      let events: Record<string, EventEntry>;
      try { events = await serviceEventMap(this.ctx, row); } catch { continue; }
      if (!Object.keys(events).length) continue;
      for (const entry of Object.values(events)) {
        if (scriptable) {
          entry.endpoints = entry.endpoints.flatMap((e) => (entry.type === 'api' ? [e, `${e}.pre_process`, `${e}.post_process`, `${e}.queued`] : [e, `${e}.queued`]));
        }
        all.push(...entry.endpoints);
      }
      map[String(row.name)] = events;
    }
    if (this.request.paramBool(ApiOptions.AS_LIST)) return { [WRAPPER]: [...new Set(all)] };
    return Object.keys(map).length ? map : [];
  }
}
