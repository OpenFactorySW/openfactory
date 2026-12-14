import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import type { Knex } from 'knex';

/**
 * Almacenes de caché (equivalen a los "stores" de Laravel que usa DreamFactory).
 * Los TTL van en segundos; 0 es para siempre. Los valores se guardan como JSON.
 */
export interface CacheStore {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown, ttlSeconds?: number): Promise<void>;
  forget(key: string): Promise<boolean | void>;
  flush(): Promise<void>;
  has?(key: string): Promise<boolean>;
  close?(): Promise<void>;
}

export async function cacheHas(store: CacheStore, key: string): Promise<boolean> {
  if (store.has) return store.has(key);
  return (await store.get(key)) !== undefined;
}

export class MemoryCache implements CacheStore {
  private map = new Map<string, { v: unknown; exp: number }>();
  async get<T>(key: string): Promise<T | undefined> {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.exp && e.exp < Date.now()) { this.map.delete(key); return undefined; }
    return structuredClone(e.v) as T;
  }
  async has(key: string): Promise<boolean> { return (await this.get(key)) !== undefined; }
  async put(key: string, value: unknown, ttlSeconds = 0): Promise<void> {
    this.map.set(key, { v: structuredClone(value), exp: ttlSeconds ? Date.now() + ttlSeconds * 1000 : 0 });
  }
  async forget(key: string): Promise<boolean> { return this.map.delete(key); }
  async flush(): Promise<void> { this.map.clear(); }
}

/** Un archivo JSON por clave en un directorio (store "file" de Laravel). */
export class FileCache implements CacheStore {
  constructor(private dir: string) {}
  private path(key: string): string {
    const h = createHash('sha1').update(key).digest('hex');
    return join(this.dir, h.slice(0, 2), h);
  }
  async get<T>(key: string): Promise<T | undefined> {
    let raw: string;
    try { raw = await readFile(this.path(key), 'utf8'); } catch { return undefined; }
    try {
      const e = JSON.parse(raw) as { v: unknown; exp: number };
      if (e.exp && e.exp < Date.now()) { await this.forget(key); return undefined; }
      return e.v as T;
    } catch { return undefined; }
  }
  async has(key: string): Promise<boolean> { return (await this.get(key)) !== undefined; }
  async put(key: string, value: unknown, ttlSeconds = 0): Promise<void> {
    const p = this.path(key);
    await mkdir(join(p, '..'), { recursive: true });
    await writeFile(p, JSON.stringify({ v: value ?? null, exp: ttlSeconds ? Date.now() + ttlSeconds * 1000 : 0 }));
  }
  async forget(key: string): Promise<boolean> {
    try { await rm(this.path(key)); return true; } catch { return false; }
  }
  async flush(): Promise<void> {
    for (const d of await readdir(this.dir).catch(() => [] as string[])) await rm(join(this.dir, d), { recursive: true, force: true });
  }
}

/**
 * Caché en la BD de sistema (store "database" de Laravel), tabla of_cache. La comparten todos
 * los procesos que usan la misma BD; es la que usa el modo cluster si CACHE_DRIVER es array.
 */
export class DatabaseCache implements CacheStore {
  private puts = 0;
  constructor(private readonly db: Knex, private readonly table = 'of_cache') {}

  private now(): number { return Math.floor(Date.now() / 1000); }

  async get<T>(key: string): Promise<T | undefined> {
    const row = (await this.db(this.table).where('key', key).first()) as { value: string; expiration: number | string } | undefined;
    if (!row) return undefined;
    const exp = Number(row.expiration);
    if (exp && exp < this.now()) { await this.forget(key); return undefined; }
    try { return JSON.parse(row.value) as T; } catch { return undefined; }
  }
  async has(key: string): Promise<boolean> { return (await this.get(key)) !== undefined; }
  async put(key: string, value: unknown, ttlSeconds = 0): Promise<void> {
    const rec = { value: JSON.stringify(value ?? null), expiration: ttlSeconds ? this.now() + Math.ceil(ttlSeconds) : 0 };
    // Sin upsert portable entre los cinco motores: actualizar y, si no había fila, insertar.
    const n = await this.db(this.table).where('key', key).update(rec);
    if (!n) {
      try { await this.db(this.table).insert({ key, ...rec }); } catch {
        await this.db(this.table).where('key', key).update(rec);
      }
    }
    if (++this.puts % 500 === 0) await this.prune().catch(() => undefined);
  }
  async forget(key: string): Promise<boolean> { return (await this.db(this.table).where('key', key).delete()) > 0; }
  async flush(): Promise<void> { await this.db(this.table).delete(); }
  /** Borra las entradas vencidas. */
  async prune(): Promise<void> { await this.db(this.table).where('expiration', '>', 0).andWhere('expiration', '<', this.now()).delete(); }
}

const localRequire = createRequire(import.meta.url);

export interface RedisOptions { host?: string; port?: number; password?: string | null; db?: number; prefix?: string; options?: Record<string, unknown> | null }

interface RedisClient {
  get(k: string): Promise<string | null>;
  exists(k: string): Promise<number>;
  set(k: string, v: string, ...a: unknown[]): Promise<unknown>;
  del(k: string): Promise<number>;
  scan(cursor: string, ...a: unknown[]): Promise<[string, string[]]>;
  flushdb(): Promise<unknown>;
  quit(): Promise<unknown>;
}

/** Redis con ioredis. Con prefijo, flush borra solo las claves del prefijo. */
export class RedisCache implements CacheStore {
  private client: RedisClient;
  private prefix: string;
  constructor(o: RedisOptions) {
    const Redis = localRequire('ioredis') as new (opts: Record<string, unknown>) => RedisClient;
    this.prefix = o.prefix ?? '';
    this.client = new Redis({
      host: o.host || '127.0.0.1', port: Number(o.port) || 6379, password: o.password || undefined, db: Number(o.db) || 0,
      lazyConnect: false, maxRetriesPerRequest: 2, enableOfflineQueue: true, ...(o.options ?? {}),
    });
  }
  async get<T>(key: string): Promise<T | undefined> {
    const raw = await this.client.get(this.prefix + key);
    if (raw === null) return undefined;
    // Como RedisStore de Laravel: los números se guardan sin serializar y se leen como texto.
    if (/^-?\d+(\.\d+)?$/.test(raw)) return raw as T;
    try { return JSON.parse(raw) as T; } catch { return raw as T; }
  }
  async has(key: string): Promise<boolean> { return (await this.client.exists(this.prefix + key)) > 0; }
  async put(key: string, value: unknown, ttlSeconds = 0): Promise<void> {
    const v = JSON.stringify(value ?? null);
    if (ttlSeconds > 0) await this.client.set(this.prefix + key, v, 'EX', Math.ceil(ttlSeconds));
    else await this.client.set(this.prefix + key, v);
  }
  async forget(key: string): Promise<boolean> { return (await this.client.del(this.prefix + key)) > 0; }
  async flush(): Promise<void> {
    if (!this.prefix) { await this.client.flushdb(); return; }
    let cursor = '0';
    do {
      const [next, keys] = await this.client.scan(cursor, 'MATCH', `${this.prefix}*`, 'COUNT', 500);
      for (const k of keys) await this.client.del(k);
      cursor = next;
    } while (cursor !== '0');
  }
  async close(): Promise<void> { await this.client.quit().catch(() => undefined); }
}

interface MemjsClient {
  get(k: string): Promise<{ value: Buffer | null }>;
  set(k: string, v: string, o: { expires?: number }): Promise<boolean>;
  delete(k: string): Promise<boolean>;
  flush(): Promise<unknown>;
  close(): void;
}

/** Memcached con memjs (protocolo binario). Las claves se resumen si no caben en 250 bytes. */
export class MemcachedCache implements CacheStore {
  private client: MemjsClient;
  constructor(o: { host?: string; port?: number; username?: string; password?: string; options?: Record<string, unknown> | null }) {
    const memjs = localRequire('memjs') as { Client: { create(servers: string, opts: Record<string, unknown>): MemjsClient } };
    this.client = memjs.Client.create(`${o.host || '127.0.0.1'}:${Number(o.port) || 11211}`, {
      username: o.username, password: o.password, retries: 1, timeout: 2, ...(o.options ?? {}),
    });
  }
  private k(key: string): string {
    return key.length <= 200 && !/\s/.test(key) ? key : `h:${createHash('sha256').update(key).digest('hex')}`;
  }
  async get<T>(key: string): Promise<T | undefined> {
    const { value } = await this.client.get(this.k(key));
    if (value === null || value === undefined) return undefined;
    try { return JSON.parse(value.toString('utf8')) as T; } catch { return value.toString('utf8') as T; }
  }
  async has(key: string): Promise<boolean> { return (await this.get(key)) !== undefined; }
  async put(key: string, value: unknown, ttlSeconds = 0): Promise<void> {
    await this.client.set(this.k(key), JSON.stringify(value ?? null), { expires: ttlSeconds > 0 ? Math.ceil(ttlSeconds) : 0 });
  }
  async forget(key: string): Promise<boolean> { return this.client.delete(this.k(key)); }
  async flush(): Promise<void> { await this.client.flush(); }
  async close(): Promise<void> { this.client.close(); }
}

export type CacheDriver = 'array' | 'file' | 'redis' | 'memcached' | 'database';

/** Nombre normalizado del driver (CACHE_DRIVER): memory equivale a array. */
export function normalizeCacheDriver(v: string | undefined): CacheDriver {
  const d = (v || 'array').toLowerCase();
  if (d === 'memory') return 'array';
  if (d === 'file' || d === 'redis' || d === 'memcached' || d === 'database') return d;
  return 'array';
}

/** Crea el store de un driver con la configuración del entorno (.env). */
export function createCacheStore(driver: CacheDriver, env: NodeJS.ProcessEnv = process.env, db?: Knex): CacheStore {
  switch (driver) {
    case 'database':
      if (!db) throw new Error('The database cache store needs the system database.');
      return new DatabaseCache(db);
    case 'file': return new FileCache(env.CACHE_PATH || join(env.DF_MANAGED_STORAGE_PATH || 'storage', 'framework', 'cache'));
    case 'redis': return new RedisCache({
      host: env.REDIS_HOST, port: Number(env.REDIS_PORT) || 6379, password: env.REDIS_PASSWORD || null,
      db: Number(env.REDIS_DATABASE ?? env.REDIS_DB) || 0, prefix: env.CACHE_PREFIX ?? 'openfactory:',
    });
    case 'memcached': return new MemcachedCache({
      host: env.MEMCACHED_HOST, port: Number(env.MEMCACHED_PORT) || 11211,
      username: env.MEMCACHED_USERNAME || undefined, password: env.MEMCACHED_PASSWORD || undefined,
    });
    default: return new MemoryCache();
  }
}
