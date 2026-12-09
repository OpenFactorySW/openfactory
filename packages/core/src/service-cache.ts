import type { Platform } from './platform.ts';

/**
 * Caché de respuestas por servicio (Cacheable / ServiceCacheable de df-core) sobre la caché de la plataforma.
 * Guarda la lista de claves del servicio para poder vaciarla al cambiar el esquema o la configuración.
 * El TTL va en minutos y, como en Laravel 5.5, un TTL de 0 no guarda nada.
 */
export class ServiceCache {
  private prefix: string;
  constructor(private platform: Platform, serviceName: string) {
    this.prefix = `service:${serviceName.toLowerCase()}:`;
  }

  async get<T>(key: string): Promise<T | undefined> {
    return this.platform.cache.get<T>(this.prefix + key);
  }

  async put(key: string, value: unknown, ttlMinutes: number): Promise<void> {
    if (!(ttlMinutes > 0)) return;
    await this.platform.cache.put(this.prefix + key, value, ttlMinutes * 60);
    const keys = (await this.platform.cache.get<string[]>(this.prefix + 'cache_keys')) ?? [];
    if (!keys.includes(key)) { keys.push(key); await this.platform.cache.put(this.prefix + 'cache_keys', keys, 0); }
  }

  /** Guarda sin vencimiento (addToCache(..., true) de DreamFactory); se borra con flush(). */
  async forever(key: string, value: unknown): Promise<void> {
    await this.platform.cache.put(this.prefix + key, value, 0);
    const keys = (await this.platform.cache.get<string[]>(this.prefix + 'cache_keys')) ?? [];
    if (!keys.includes(key)) { keys.push(key); await this.platform.cache.put(this.prefix + 'cache_keys', keys, 0); }
  }

  async forget(key: string): Promise<void> { await this.platform.cache.forget(this.prefix + key); }

  async flush(): Promise<void> {
    const keys = (await this.platform.cache.get<string[]>(this.prefix + 'cache_keys')) ?? [];
    for (const k of keys) await this.platform.cache.forget(this.prefix + k);
    await this.platform.cache.forget(this.prefix + 'cache_keys');
  }
}

/** Vacía la caché de respuestas de un servicio cuando se edita o se borra. */
export function flushServiceCacheOnPurge(platform: Platform): void {
  platform.services.onPurge((name) => { if (name) void new ServiceCache(platform, name).flush().catch(() => undefined); });
}
