import {
  BadRequestException, decrypt, encrypt, toBool, type ConfigHandler, type HandlerContext, type Knex, type Row, type SessionContext,
} from '@openfactory/core';
import { catalogEntry } from '@openfactory/system';

/**
 * Configuración de los servicios de mensajería y webhooks: va en service.config (JSON), como el servicio de IA,
 * sin tablas nuevas. Los secretos se guardan cifrados con APP_KEY y se devuelven enmascarados.
 */

export const MASK = '**********';

export interface ConfigSpec {
  /** Campos que se guardan; los demás se ignoran. */
  fields: string[];
  /** Secretos: cifrados al guardar, enmascarados al leer. */
  secrets?: string[];
  integers?: string[];
  booleans?: string[];
  /** Arreglos de textos (se limpian los vacíos). */
  lists?: string[];
  defaults?: Row;
  /** Validación final; lanza BadRequestException con el mensaje para el administrador. */
  validate?(cfg: Row): void;
}

export async function readRaw(db: Knex, serviceId: number): Promise<Row> {
  const row = (await db('service').select('config').where('id', serviceId).first()) as Row | undefined;
  if (typeof row?.config === 'string' && row.config) { try { return JSON.parse(row.config) as Row; } catch { /* vacío */ } }
  if (row?.config && typeof row.config === 'object') return row.config as Row;
  return {};
}

function toInt(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function toList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x ?? '').trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
  return [];
}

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
        if (spec.integers?.includes(f)) v = toInt(v);
        else if (spec.booleans?.includes(f)) v = v === null || v === undefined ? null : toBool(v);
        else if (spec.lists?.includes(f)) v = toList(v);
        else if (typeof v === 'string') v = v.trim() || null;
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
export async function settings(db: Knex, appKey: string, serviceId: number, spec: ConfigSpec, session?: SessionContext): Promise<Row> {
  const raw = await readRaw(db, serviceId);
  const cfg: Row = {};
  for (const f of spec.fields) cfg[f] = raw[f] ?? spec.defaults?.[f] ?? null;
  for (const s of spec.secrets ?? []) {
    if (cfg[s]) { try { cfg[s] = decrypt(String(cfg[s]), appKey); } catch { /* texto plano */ } }
  }
  if (session) {
    const swap = (v: unknown): unknown => (typeof v === 'string' ? session.replaceLookups(v, true) : Array.isArray(v) ? v.map(swap) : v);
    for (const [k, v] of Object.entries(cfg)) cfg[k] = swap(v);
  }
  return cfg;
}

export function ctxSettings(ctx: HandlerContext, serviceId: number, spec: ConfigSpec): Promise<Row> {
  return settings(ctx.db, ctx.platform.config.appKey, serviceId, spec, ctx.session);
}

export function required(cfg: Row, field: string, label: string): void {
  const v = cfg[field];
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) throw new BadRequestException(`${label} is required.`);
}

/** Campos comunes de los servicios que escuchan mensajes. */
export const LISTEN_FIELDS = ['subscriptions', 'app_id', 'on_error'];
export const ON_ERROR = ['retry', 'discard'];

export function validateListen(cfg: Row): void {
  if (cfg.on_error && !ON_ERROR.includes(String(cfg.on_error))) throw new BadRequestException(`On error must be one of: ${ON_ERROR.join(', ')}.`);
}
