import {
  BadRequestException, BaseRestService, InternalServerErrorException, MemcachedCache, NotFoundException, RedisCache,
  ServiceResponse, ServiceTypeGroups, cacheHas, type CacheStore, type HandlerContext, type Platform, type Row,
  type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { catalogEntry, configTableHandler, readConfigTable, type ConfigTableSpec } from '@openfactory/system';

/**
 * Servicios de caché de df-cache (Apache-2.0): cache_local, cache_redis y cache_memcached.
 * Guardan pares clave/valor; la clave es la ruta del recurso con "/" cambiado por ".".
 * Los TTL van en minutos, como en DreamFactory 2.14 (Laravel 5).
 */

const SPECS: Record<string, ConfigTableSpec> = {
  cache_local: { table: 'local_cache_config', fields: ['store', 'default_ttl'], casts: { default_ttl: 'integer' }, defaults: { default_ttl: 300 } },
  cache_redis: {
    table: 'redis_config', fields: ['host', 'port', 'password', 'database_index', 'options', 'default_ttl'],
    casts: { port: 'integer', database_index: 'integer', options: 'array', default_ttl: 'integer' },
    encrypted: ['password'], masked: ['password'], defaults: { port: 6379, database_index: 0, default_ttl: 300 },
  },
  cache_memcached: {
    table: 'memcached_config', fields: ['host', 'port', 'default_ttl'],
    casts: { port: 'integer', default_ttl: 'integer' }, defaults: { port: 11211, default_ttl: 300 },
  },
};

/** Conexiones a Redis y Memcached por servicio; se cierran al editar o borrar el servicio. */
const remoteStores = new Map<string, { sig: string; store: CacheStore }>();

async function storeFor(info: ServiceInfo, ctx: HandlerContext): Promise<{ store: CacheStore; ttl: number }> {
  const raw = await readConfigTable(SPECS[info.type], info.id, ctx, false);
  const cfg: Row = {};
  for (const [k, v] of Object.entries(raw)) cfg[k] = typeof v === 'string' ? ctx.session.replaceLookups(v, true) : v;
  const ttl = cfg.default_ttl == null || cfg.default_ttl === '' ? 300 : Number(cfg.default_ttl);
  if (info.type === 'cache_local') {
    try {
      return { store: ctx.platform.cacheStore((cfg.store as string) || null), ttl };
    } catch {
      throw new InternalServerErrorException(`Invalid cache store provided  [${String(cfg.store)}]`);
    }
  }
  const key = info.name.toLowerCase();
  const sig = JSON.stringify(cfg);
  const cached = remoteStores.get(key);
  if (cached && cached.sig === sig) return { store: cached.store, ttl };
  if (cached) await cached.store.close?.().catch(() => undefined);
  const options = cfg.options && typeof cfg.options === 'object' ? (cfg.options as Row) : null;
  const store = info.type === 'cache_redis'
    ? new RedisCache({ host: cfg.host as string, port: Number(cfg.port) || 6379, password: (cfg.password as string) || null, db: Number(cfg.database_index) || 0, options })
    : new MemcachedCache({ host: cfg.host as string, port: Number(cfg.port) || 11211, options });
  remoteStores.set(key, { sig, store });
  return { store, ttl };
}

export class CacheService extends BaseRestService {
  private store!: CacheStore;
  private ttl = 300;

  async handle(...args: Parameters<BaseRestService['handle']>): Promise<ServiceResponse> {
    const [, , ctx] = args;
    const s = await storeFor(this.info, ctx);
    this.store = s.store;
    this.ttl = s.ttl;
    return super.handle(...args);
  }

  private get key(): string { return this.resourcePath.replace(/\//g, '.'); }

  /** Minutos a segundos; "forever" es 0. */
  private seconds(): number {
    const ttl = this.request.param('ttl');
    const minutes = ttl !== undefined ? Number(ttl) : this.ttl;
    return Number.isFinite(minutes) && minutes > 0 ? minutes * 60 : 0;
  }

  /** getPayloadData de df-cache: texto plano tal cual; JSON que no es objeto ni arreglo, como texto. */
  private payloadData(): unknown {
    const ct = (this.request.contentType ?? '').toLowerCase();
    const content = this.request.content ? this.request.content.toString('utf8') : undefined;
    if ((ct === 'text/plain' || ct === 'txt') && content !== undefined) return content;
    if (ct.includes('json') && content !== undefined) {
      if (!['{', '['].includes(content.slice(0, 1)) && !['}', ']'].includes(content.slice(-1))) return content;
    }
    return this.request.payload;
  }

  protected async handleGET(): Promise<unknown> {
    const key = this.key;
    if (!key) {
      if (this.request.paramBool('as_access_list')) return { resource: await this.accessList(this.ctx) };
      throw new BadRequestException('No key/resource provide. Please provide a cache key to retrieve.');
    }
    const def = this.request.param('default');
    const has = await cacheHas(this.store, key);
    if (!has && !def) throw new NotFoundException(`No value found for key '${key}'.`);
    const pull = this.request.paramBool('clear', this.request.paramBool('pull'));
    const value = has ? await this.store.get(key) : def;
    if (pull && has) await this.store.forget(key);
    return new ServiceResponse(value ?? null);
  }

  protected async handlePUT(): Promise<unknown> {
    const key = this.key;
    const payload = this.payloadData();
    const ttl = this.request.paramBool('forever') ? 0 : this.seconds();
    if (isEmpty(payload)) throw new BadRequestException('No value/payload provided to store in cache.');
    if (key) {
      await this.store.put(key, payload, ttl);
      return { [key]: payload };
    }
    if (!payload || typeof payload !== 'object') throw new BadRequestException('Invalid payload provided. Please provide a key/value pair.');
    for (const [k, v] of Object.entries(payload as Row)) await this.store.put(k, v, ttl);
    return { success: true };
  }

  protected async handlePATCH(): Promise<unknown> { return this.handlePUT(); }

  protected async handlePOST(): Promise<unknown> {
    const key = this.key;
    const payload = this.payloadData();
    if (key && await cacheHas(this.store, key)) {
      throw new BadRequestException(`Key '${key}' already exists in cache. Use PUT to update existing key.`);
    }
    if (!key && payload && typeof payload === 'object') {
      const bad: string[] = [];
      for (const k of Object.keys(payload as Row)) if (await cacheHas(this.store, k)) bad.push(k);
      if (bad.length) throw new BadRequestException(`Nothing was stored in cache. One or more key(s) already exists (${bad.join(',')})`);
    }
    const result = await this.handlePUT();
    return new ServiceResponse(result, 201);
  }

  protected async handleDELETE(): Promise<unknown> {
    const key = this.key;
    if (!key) throw new BadRequestException('No key/resource provide. Please provide a cache key to delete.');
    const r = await this.store.forget(key);
    return { success: r !== false };
  }
}

/** empty() de PHP. */
function isEmpty(v: unknown): boolean {
  if (v === undefined || v === null || v === false || v === '' || v === '0' || v === 0) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') return Object.keys(v as Row).length === 0;
  return false;
}

function cacheServiceType(name: string): ServiceTypeDef {
  const e = catalogEntry(name);
  return {
    name, label: e?.label ?? name, description: e?.description ?? '', group: e?.group ?? ServiceTypeGroups.CACHE,
    singleton: false, dependenciesRequired: e?.dependencies_required ?? null, subscriptionRequired: e?.subscription_required ?? null,
    serviceDefinitionEditable: e?.service_definition_editable ?? false,
    config: configTableHandler(name, SPECS[name]),
    factory: (info) => new CacheService(info),
  };
}

export const CACHE_TYPES = Object.keys(SPECS);

export function registerCache(platform: Platform): void {
  for (const t of CACHE_TYPES) platform.services.addType(cacheServiceType(t));
  platform.services.onPurge((name) => {
    for (const [k, v] of [...remoteStores]) {
      if (!name || k === name) { remoteStores.delete(k); void v.store.close?.(); }
    }
  });
}
