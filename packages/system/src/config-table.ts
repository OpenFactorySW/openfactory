import { decrypt, encrypt, toBool, type ConfigHandler, type HandlerContext, type Row } from '@openfactory/core';
import { catalogEntry } from './catalog.ts';

/**
 * Configuración de un servicio guardada en su tabla *_config (BaseServiceConfigModel de df-core):
 * campos cifrados con APP_KEY, campos enmascarados al leer, y opcionalmente las rutas públicas de
 * archivos (file_service_config) y los parámetros de email (email_parameters_config).
 */
export interface ConfigTableSpec {
  /** Tabla de configuración; sin tabla solo se guardan las extensiones (archivos, parámetros). */
  table?: string;
  fields: string[];
  defaults?: Row;
  encrypted?: string[];
  /** Campos que se devuelven como "**********". */
  masked?: string[];
  casts?: Record<string, 'integer' | 'boolean' | 'array'>;
  /** Agrega public_path y container (SupportsFiles). */
  files?: boolean;
  /** Agrega parameters (SupportsEmailParameters). */
  emailParams?: boolean;
  /** Tipo cuyo config_schema se usa (por defecto el del servicio). */
  schemaType?: string;
  /** Guardar "" tal cual en lugar de null (los modelos de df-email no convierten vacíos). */
  keepEmpty?: boolean;
  /** Validación antes de guardar. */
  validate?(config: Row): void;
}

export const MASK = '**********';

function cast(v: unknown, t: string | undefined): unknown {
  if (v === null || v === undefined) return v ?? null;
  if (t === 'integer') { const n = Number(v); return Number.isNaN(n) ? v : n; }
  if (t === 'boolean') return toBool(v);
  if (t === 'array') {
    if (typeof v === 'string') { try { return JSON.parse(v); } catch { return v; } }
    return v;
  }
  return v;
}

function dec(v: unknown, key: string): unknown {
  if (typeof v !== 'string' || !v) return v;
  try { return decrypt(v, key); } catch { return v; }
}

/** Lee la configuración sin enmascarar (para conectarse). */
export async function readConfigTable(spec: ConfigTableSpec, serviceId: number, ctx: HandlerContext, protect = false): Promise<Row> {
  const key = ctx.platform.config.appKey;
  const out: Row = {};
  if (spec.table) {
    const row = (await ctx.db(spec.table).where('service_id', serviceId).first()) as Row | undefined;
    out.service_id = serviceId;
    for (const f of spec.fields) {
      let v: unknown = row?.[f] ?? null;
      if (spec.encrypted?.includes(f)) v = dec(v, key);
      v = cast(v, spec.casts?.[f]);
      if (protect && spec.masked?.includes(f) && v !== null && v !== '') v = MASK;
      out[f] = v;
    }
  }
  if (spec.files) {
    if (!spec.table) out.service_id = serviceId;
    const fc = (await ctx.db('file_service_config').where('service_id', serviceId).first()) as Row | undefined;
    out.public_path = cast(fc?.public_path ?? null, 'array');
    out.container = fc?.container ?? null;
  }
  if (spec.emailParams) {
    const rows = (await ctx.db('email_parameters_config').where('service_id', serviceId).orderBy('id')) as Row[];
    out.parameters = rows.map((r) => ({ id: Number(r.id), service_id: Number(r.service_id), name: r.name, value: r.value, active: toBool(r.active) }));
  }
  return out;
}

export function configTableHandler(type: string, spec: ConfigTableSpec): ConfigHandler {
  return {
    load: (serviceId, ctx) => readConfigTable(spec, serviceId, ctx, true),

    async save(serviceId, config, ctx) {
      spec.validate?.(config);
      const key = ctx.platform.config.appKey;
      if (spec.table) {
        const existing = (await ctx.db(spec.table).where('service_id', serviceId).first()) as Row | undefined;
        const data: Row = {};
        for (const f of spec.fields) {
          if (!(f in config)) continue;
          let v = config[f];
          if (spec.masked?.includes(f) && v === MASK) continue;
          if (v === '' && !spec.keepEmpty) v = null;
          if (spec.casts?.[f] === 'boolean' && v !== null && v !== undefined) v = toBool(v) ? 1 : 0;
          else if (spec.casts?.[f] === 'array' && v !== null && v !== undefined && typeof v !== 'string') v = JSON.stringify(v);
          if (spec.encrypted?.includes(f) && v !== null && v !== undefined) v = encrypt(String(v), key);
          data[f] = v;
        }
        if (existing) { if (Object.keys(data).length) await ctx.db(spec.table).where('service_id', serviceId).update(data); }
        else {
          const rec: Row = { service_id: serviceId };
          for (const [k, v] of Object.entries(spec.defaults ?? {})) rec[k] = v;
          await ctx.db(spec.table).insert({ ...rec, ...data });
        }
      }
      if (spec.files && ('public_path' in config || 'container' in config)) {
        const data: Row = {};
        if ('public_path' in config) data.public_path = config.public_path == null || config.public_path === '' ? null : JSON.stringify(config.public_path);
        if ('container' in config) data.container = config.container === '' ? null : config.container ?? null;
        const has = await ctx.db('file_service_config').where('service_id', serviceId).first();
        if (has) await ctx.db('file_service_config').where('service_id', serviceId).update(data);
        else await ctx.db('file_service_config').insert({ service_id: serviceId, ...data });
      }
      if (spec.emailParams && 'parameters' in config) {
        // Cada guardado reemplaza todos los parámetros (alwaysNewOnSet).
        await ctx.db('email_parameters_config').where('service_id', serviceId).delete();
        const params = Array.isArray(config.parameters) ? (config.parameters as Row[]) : [];
        for (const p of params) {
          if (!p || typeof p !== 'object' || !p.name) continue;
          await ctx.db('email_parameters_config').insert({
            service_id: serviceId, name: String(p.name), value: p.value == null ? null : String(p.value),
            active: p.active === undefined ? 1 : toBool(p.active) ? 1 : 0,
          });
        }
      }
    },

    async remove(serviceId, ctx) {
      if (spec.table) await ctx.db(spec.table).where('service_id', serviceId).delete();
      if (spec.files) await ctx.db('file_service_config').where('service_id', serviceId).delete();
      if (spec.emailParams) await ctx.db('email_parameters_config').where('service_id', serviceId).delete();
    },

    async schema() { return (catalogEntry(spec.schemaType ?? type)?.config_schema ?? []) as unknown[]; },
  };
}
