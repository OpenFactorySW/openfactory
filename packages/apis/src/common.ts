import {
  BadRequestException, RequestorTypes, decrypt, encrypt, internalRequest, toBool, type ConfigHandler, type HandlerContext, type Knex, type Row,
} from '@openfactory/core';
import { catalogEntry } from '@openfactory/system';

/** Configuración en service.config (JSON) con secretos cifrados, como los servicios de IA y mensajería. */
export const MASK = '**********';

export interface ConfigSpec {
  fields: string[];
  secrets?: string[];
  integers?: string[];
  booleans?: string[];
  lists?: string[];
  objects?: string[];
  defaults?: Row;
  validate?(cfg: Row): void;
}

export async function readRaw(db: Knex, serviceId: number): Promise<Row> {
  const row = (await db('service').select('config').where('id', serviceId).first()) as Row | undefined;
  if (typeof row?.config === 'string' && row.config) { try { return JSON.parse(row.config) as Row; } catch { /* vacío */ } }
  if (row?.config && typeof row.config === 'object') return row.config as Row;
  return {};
}

const toList = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\n,]/) : []).map((x) => String(x ?? '').trim()).filter(Boolean);

export function configHandler(type: string, spec: ConfigSpec): ConfigHandler {
  return {
    async load(serviceId, ctx) {
      const cfg = await readRaw(ctx.db, serviceId);
      const out: Row = { service_id: serviceId };
      for (const f of spec.fields) out[f] = cfg[f] ?? spec.defaults?.[f] ?? null;
      for (const s of spec.secrets ?? []) out[s] = cfg[s] ? MASK : null;
      return out;
    },
    async save(serviceId, config, ctx) {
      const cur = await readRaw(ctx.db, serviceId);
      for (const f of spec.fields) {
        if (!(f in config)) continue;
        let v = config[f];
        if (spec.secrets?.includes(f)) {
          if (v === MASK) continue;
          cur[f] = v ? encrypt(String(v), ctx.platform.config.appKey) : null;
          continue;
        }
        if (v === '') v = null;
        if (spec.integers?.includes(f)) v = v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Math.trunc(Number(v));
        else if (spec.booleans?.includes(f)) v = v === null || v === undefined ? null : toBool(v);
        else if (spec.lists?.includes(f)) v = toList(v);
        else if (spec.objects?.includes(f)) v = v && typeof v === 'object' && !Array.isArray(v) ? v : null;
        else if (typeof v === 'string' && f !== 'proto' && f !== 'instructions') v = v.trim() || null;
        cur[f] = v ?? null;
      }
      for (const [k, v] of Object.entries(spec.defaults ?? {})) if (cur[k] === undefined || cur[k] === null) cur[k] = v;
      spec.validate?.(cur);
      await ctx.db('service').where('id', serviceId).update({ config: JSON.stringify(cur) });
    },
    async schema() { return (catalogEntry(type)?.config_schema ?? []) as unknown[]; },
  };
}

/** Configuración lista para usar: secretos descifrados y lookups ({nombre}) reemplazados. */
export async function settings(ctx: HandlerContext, serviceId: number, spec: ConfigSpec): Promise<Row> {
  const raw = await readRaw(ctx.db, serviceId);
  const cfg: Row = {};
  for (const f of spec.fields) cfg[f] = raw[f] ?? spec.defaults?.[f] ?? null;
  for (const s of spec.secrets ?? []) if (cfg[s]) { try { cfg[s] = decrypt(String(cfg[s]), ctx.platform.config.appKey); } catch { /* texto plano */ } }
  const swap = (v: unknown): unknown => (typeof v === 'string' ? ctx.session.replaceLookups(v, true)
    : Array.isArray(v) ? v.map(swap) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Row).map(([k, x]) => [k, swap(x)])) : v);
  for (const [k, v] of Object.entries(cfg)) if (k !== 'proto') cfg[k] = swap(v);
  return cfg;
}

export function required(cfg: Row, field: string, label: string): void {
  const v = cfg[field];
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) throw new BadRequestException(`${label} is required.`);
}

/** Llamada interna con la sesión de quien llama: pasa por sus roles y por los scripts de eventos. */
export async function call(ctx: HandlerContext, method: string, path: string, body?: unknown, params?: Row): Promise<{ status: number; content: unknown }> {
  // Como API (no como script): los permisos del rol para "API" son los que valen para quien llama.
  const res = await internalRequest(ctx, method, path, body, { parameters: params, requestor: RequestorTypes.API });
  return { status: res.status, content: res.content };
}

/** Mensaje de error de una respuesta de la API. */
export function errorText(content: unknown, status: number): string {
  const e = (content as Row | null)?.error as Row | undefined;
  return String(e?.message ?? (typeof content === 'string' ? content : `HTTP ${status}`));
}
