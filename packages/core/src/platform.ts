import type { Knex } from 'knex';
import { hostname } from 'node:os';
import type { AppConfig } from './config.ts';
import { createDb } from './db.ts';
import { createCacheStore, normalizeCacheDriver, type CacheDriver, type CacheStore } from './cache.ts';
import { JwtManager } from './jwt.ts';
import { inClusterWorker } from './cluster.ts';
import { EventBus } from './events.ts';
import { ServiceManager } from './service-manager.ts';
import { setErrorEscaping } from './errors.ts';
import type { ModelContext } from './model.ts';
import type { HandlerContext } from './service.ts';

/** Todo lo compartido por la aplicación: config, BD, caché, JWT, eventos y catálogo de servicios. */
export class Platform {
  readonly db: Knex;
  readonly cache: CacheStore;
  /** Driver de la caché de la plataforma (CACHE_DRIVER: array, file, redis o memcached). */
  readonly cacheDriver: CacheDriver;
  private stores = new Map<string, CacheStore>();
  readonly jwt: JwtManager;
  readonly events = new EventBus();
  readonly services: ServiceManager;
  readonly host = hostname();
  /** URL local del propio servidor (la usan los scripts externos para llamar a la API). */
  localUrl = 'http://127.0.0.1:8080';

  constructor(readonly config: AppConfig, opts: { db?: Knex; cache?: CacheStore } = {}) {
    setErrorEscaping(config.escapeErrorMessages);
    this.db = opts.db ?? createDb(config.db);
    const driver = normalizeCacheDriver(process.env.CACHE_DRIVER);
    // En modo cluster la caché "array" sería distinta en cada proceso (y la lista negra de JWT
    // también): se usa la BD de sistema, salvo que CACHE_DRIVER sea redis, memcached o file.
    this.cacheDriver = driver === 'array' && inClusterWorker() ? 'database' : driver;
    this.cache = opts.cache ?? createCacheStore(this.cacheDriver, process.env, this.db);
    this.stores.set(this.cacheDriver, this.cache);
    this.jwt = new JwtManager({ secret: config.jwtSecret, ttlMinutes: config.jwtTtl, refreshTtlMinutes: config.jwtRefreshTtl, blacklist: this.cache });
    this.services = new ServiceManager(this);
  }

  modelContext(ctx: HandlerContext): ModelContext {
    return {
      db: ctx.db,
      session: ctx.session,
      appKey: this.config.appKey,
      maxRecordsReturned: this.config.maxRecordsReturned,
      services: { nameById: (id) => this.services.getServiceNameById(id), baseUrl: ctx.baseUrl },
    };
  }

  /** Store de caché por nombre (servicio cache_local); sin nombre, el de la plataforma. */
  cacheStore(name?: string | null): CacheStore {
    const driver = name ? normalizeCacheDriver(name) : this.cacheDriver;
    if (name && normalizeCacheDriver(name) === 'array' && !['array', 'memory'].includes(name.toLowerCase())) {
      throw new Error(`Invalid cache store provided  [${name}]`);
    }
    let s = this.stores.get(driver);
    if (!s) { s = createCacheStore(driver, process.env, this.db); this.stores.set(driver, s); }
    return s;
  }

  async close(): Promise<void> {
    for (const s of this.stores.values()) await s.close?.().catch(() => undefined);
    await this.db.destroy();
  }
}
