/** Caché en memoria con TTL. Interfaz mínima para poder cambiarla por Redis más adelante. */
export interface CacheStore {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown, ttlSeconds?: number): Promise<void>;
  forget(key: string): Promise<void>;
  flush(): Promise<void>;
}

export class MemoryCache implements CacheStore {
  private map = new Map<string, { v: unknown; exp: number }>();
  async get<T>(key: string): Promise<T | undefined> {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.exp && e.exp < Date.now()) { this.map.delete(key); return undefined; }
    return e.v as T;
  }
  async put(key: string, value: unknown, ttlSeconds = 0): Promise<void> {
    this.map.set(key, { v: value, exp: ttlSeconds ? Date.now() + ttlSeconds * 1000 : 0 });
  }
  async forget(key: string): Promise<void> { this.map.delete(key); }
  async flush(): Promise<void> { this.map.clear(); }
}
