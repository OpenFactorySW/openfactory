import {
  BaseRestService, ServiceCache, ServiceResponse, ServiceTypeGroups, toBool,
  type ConfigHandler, type HandlerContext, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { catalogEntry, serviceDoc } from '@openfactory/system';
import { handleScript } from './runner.ts';
import { loadStoredScript } from './storage.ts';

/** Tipos de servicio de script (Script de df-script). TypeScript es un agregado de OpenFactory. */
export const SCRIPT_SERVICE_TYPES = ['nodejs', 'php', 'python', 'typescript', 'v8js', 'go', 'rust'] as const;

/** Tipos agregados por OpenFactory: usan la configuración de nodejs del catálogo de DreamFactory. */
const EXTRA_LABELS: Record<string, string> = { typescript: 'TypeScript', go: 'Go', rust: 'Rust' };
const catalogName = (t: string) => (t in EXTRA_LABELS ? 'nodejs' : t);

const FIELDS = ['content', 'config', 'queued', 'storage_service_id', 'scm_reference', 'scm_repository', 'storage_path', 'implements_access_list'];

function parseJson(v: unknown): unknown {
  if (typeof v !== 'string') return v ?? null;
  try { return JSON.parse(v); } catch { return v; }
}

/** Configuración en script_config + service_cache_config, como ScriptConfig::getConfig. */
export function scriptConfigHandler(type: string): ConfigHandler {
  return {
    async load(serviceId, ctx) {
      const row = (await ctx.db('script_config').where('service_id', serviceId).first()) as Row | undefined;
      const out: Row = { service_id: serviceId };
      for (const f of FIELDS) out[f] = row?.[f] ?? null;
      out.config = parseJson(out.config) ?? [];
      out.queued = toBool(out.queued);
      out.implements_access_list = toBool(out.implements_access_list);
      out.storage_service_id = out.storage_service_id == null ? null : Number(out.storage_service_id);
      const cache = await ctx.db('service_cache_config').where('service_id', serviceId).first();
      if (cache) {
        out.cache_enabled = toBool(cache.cache_enabled);
        out.cache_ttl = Number(cache.cache_ttl ?? 0);
      }
      out.type = type;
      return out;
    },

    async save(serviceId, config, ctx) {
      // Go y Rust: se compila al guardar para devolver los errores de compilación.
      if ((type === 'go' || type === 'rust') && typeof config.content === 'string' && config.content.trim()) {
        const { validateScript } = await import('./index.ts');
        await validateScript(type, config.content, (typeof config.config === 'object' && config.config ? config.config : {}) as Row);
      }
      const data: Row = {};
      for (const f of FIELDS) {
        if (!(f in config)) continue;
        let v = config[f];
        if (f === 'config') v = v == null || v === '' ? null : typeof v === 'string' ? v : JSON.stringify(v);
        else if (f === 'queued' || f === 'implements_access_list') v = toBool(v) ? 1 : 0;
        else if (v === '') v = null;
        data[f] = v;
      }
      const has = await ctx.db('script_config').where('service_id', serviceId).first();
      if (has) { if (Object.keys(data).length) await ctx.db('script_config').where('service_id', serviceId).update(data); }
      else await ctx.db('script_config').insert({ service_id: serviceId, ...data });

      if ('cache_enabled' in config || 'cache_ttl' in config) {
        const cache = { cache_enabled: toBool(config.cache_enabled) ? 1 : 0, cache_ttl: Number(config.cache_ttl ?? 0) || 0 };
        const c = await ctx.db('service_cache_config').where('service_id', serviceId).first();
        if (c) await ctx.db('service_cache_config').where('service_id', serviceId).update(cache);
        else await ctx.db('service_cache_config').insert({ service_id: serviceId, ...cache });
      }
    },

    async remove(serviceId, ctx) {
      await ctx.db('script_config').where('service_id', serviceId).delete();
      await ctx.db('service_cache_config').where('service_id', serviceId).delete();
    },

    async schema() {
      return (catalogEntry(catalogName(type))?.config_schema ?? []) as unknown[];
    },
  };
}

interface CachedResponse { content: unknown; status: number; contentType: string; headers: Record<string, string> }

export class ScriptService extends BaseRestService {
  private get cfg(): Row { return (this.info.config ?? {}) as Row; }

  /** Componentes: los del servicio más las rutas del documento OpenAPI (Script::getAccessList). */
  async accessList(ctx: HandlerContext): Promise<string[]> {
    const list = await super.accessList(ctx);
    try {
      const doc = await serviceDoc({ id: this.info.id, name: this.info.name, type: this.info.type, label: this.info.label, description: this.info.description }, ctx);
      for (const raw of Object.keys((doc.paths ?? {}) as Row)) {
        const path = raw.replace(/^\/+/, '');
        if (!path) continue;
        list.push(path);
        const parts = path.split('/');
        for (let i = parts.length - 2; i >= 0; i--) if (parts[i]) list.push(`${parts[i]}/*`);
      }
    } catch { /* sin documento */ }
    return [...new Set(list)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  protected async processRequest(): Promise<unknown> {
    const cfg: Row = { ...this.cfg };
    if (!toBool(cfg.implements_access_list) && this.action === 'GET' && this.request.paramBool('as_access_list')) {
      return { resource: await this.accessList(this.ctx) };
    }
    const identifier = `service.${this.info.name}`;
    const stored = await loadStoredScript(this.ctx, cfg.storage_service_id, cfg.storage_path, cfg.scm_repository, cfg.scm_reference);
    if (stored !== null) cfg.content = stored;
    const scriptConfig = cfg.config && typeof cfg.config === 'object' && !Array.isArray(cfg.config) ? cfg.config : {};
    const data: Row = {
      request: this.request.toArray(),
      response: { content: null, content_type: null, status_code: 200 },
      resource: this.resourcePath,
    };
    if (toBool(cfg.queued)) {
      const ctx = this.ctx;
      setImmediate(() => {
        handleScript(identifier, String(cfg.content ?? ''), this.info.type, scriptConfig, data, ctx)
          .catch((e) => console.error(`Queued script '${identifier}' failed: ${(e as Error).message}`));
      });
      return new ServiceResponse({ success: true }, 202);
    }

    // Caché de respuestas GET (cache_enabled / cache_ttl en minutos), en la caché de la plataforma.
    let cacheKey: string | null = null;
    const cache = new ServiceCache(this.ctx.platform, this.info.name);
    if (toBool(cfg.cache_enabled) && this.action === 'GET') {
      const params = Object.entries(this.request.params ?? {}).filter(([k]) => k !== '_').map(([k, v]) => `${k}=${v}`).sort().join('&');
      cacheKey = `${this.resourcePath}:${params}`;
      const hit = await cache.get<CachedResponse>(cacheKey);
      if (hit) return new ServiceResponse(hit.content, hit.status, hit.contentType, hit.headers);
    }

    let result = await handleScript(identifier, String(cfg.content ?? ''), this.info.type, scriptConfig, data, this.ctx);
    if (result && typeof result === 'object' && !Array.isArray(result) && 'response' in (result as Row)) result = (result as Row).response ?? [];
    let response: ServiceResponse;
    if (result && typeof result === 'object' && !Array.isArray(result) && 'content' in (result as Row)) {
      const r = result as Row;
      response = new ServiceResponse(r.content, Number(r.status_code ?? 200) || 200);
      if (r.content_type) response.contentType = String(r.content_type);
      if (r.headers && typeof r.headers === 'object' && !Array.isArray(r.headers)) response.headers = { ...(r.headers as Record<string, string>) };
    } else {
      response = new ServiceResponse(result);
    }
    if (cacheKey && !Buffer.isBuffer(response.content)) {
      const c: CachedResponse = { content: response.content, status: response.status, contentType: response.contentType, headers: response.headers };
      await cache.put(cacheKey, c, Number(cfg.cache_ttl ?? 0) || 0);
    }
    return response;
  }
}

export function scriptServiceType(name: string): ServiceTypeDef {
  const e = catalogEntry(catalogName(name));
  return {
    name,
    label: EXTRA_LABELS[name] ?? e?.label ?? name,
    description: name === 'go' || name === 'rust' ? `Service that allows client-callable scripts written in ${EXTRA_LABELS[name]}, compiled on the server.` : e?.description ?? 'Service that allows client-callable scripts utilizing the system scripting.',
    group: e?.group ?? ServiceTypeGroups.SCRIPT,
    singleton: false,
    dependenciesRequired: e?.dependencies_required ?? null,
    subscriptionRequired: e?.subscription_required ?? null,
    serviceDefinitionEditable: e?.service_definition_editable ?? false,
    config: scriptConfigHandler(name),
    factory: (info: ServiceInfo) => new ScriptService(info),
  };
}

/** Compatibilidad: la caché de respuestas ahora vive en la caché de la plataforma y se vacía al purgar el servicio. */
export function purgeScriptCache(_service?: string): void { /* sin efecto */ }
