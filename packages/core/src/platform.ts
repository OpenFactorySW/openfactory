import type { Knex } from 'knex';
import { hostname } from 'node:os';
import type { AppConfig } from './config.ts';
import { createDb } from './db.ts';
import { MemoryCache, type CacheStore } from './cache.ts';
import { JwtManager } from './jwt.ts';
import { EventBus } from './events.ts';
import { ServiceManager } from './service-manager.ts';
import { setErrorEscaping } from './errors.ts';
import type { ModelContext } from './model.ts';
import type { HandlerContext } from './service.ts';

/** Todo lo compartido por la aplicación: config, BD, caché, JWT, eventos y catálogo de servicios. */
export class Platform {
  readonly db: Knex;
  readonly cache: CacheStore;
  readonly jwt: JwtManager;
  readonly events = new EventBus();
  readonly services: ServiceManager;
  readonly host = hostname();
  /** URL local del propio servidor (la usan los scripts externos para llamar a la API). */
  localUrl = 'http://127.0.0.1:8080';

  constructor(readonly config: AppConfig, opts: { db?: Knex; cache?: CacheStore } = {}) {
    setErrorEscaping(config.escapeErrorMessages);
    this.db = opts.db ?? createDb(config.db);
    this.cache = opts.cache ?? new MemoryCache();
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

  async close(): Promise<void> { await this.db.destroy(); }
}
