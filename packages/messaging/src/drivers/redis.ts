import { createRequire } from 'node:module';
import { hostname } from 'node:os';
import { BadRequestException, type Row } from '@openfactory/core';
import { decodeValue, encodeValue, type BrokerClient, type InMessage, type ListenHandle, type MessageHandler, type PublishRequest } from '../types.ts';

const require = createRequire(import.meta.url);

/* eslint-disable @typescript-eslint/no-explicit-any */
type Redis = any;

/**
 * Redis Streams con ioredis: XADD para publicar; XREADGROUP + XACK para las suscripciones (grupo de consumidores,
 * así varias instancias de OpenFactory se reparten los mensajes) y XRANGE o XREADGROUP para leer a pedido.
 * Los campos del mensaje: si se publica "fields" van tal cual; si no, el contenido va en el campo "data".
 */
export function redisStreamsClient(cfg: Row, serviceName: string): BrokerClient {
  const RedisCtor = require('ioredis') as new (o: Row) => Redis;
  const make = (extra: Row = {}): Redis => new RedisCtor({
    host: (cfg.host as string) || '127.0.0.1', port: Number(cfg.port) || 6379, password: (cfg.password as string) || undefined,
    username: (cfg.username as string) || undefined, db: Number(cfg.database_index) || 0, tls: cfg.tls ? {} : undefined,
    lazyConnect: false, maxRetriesPerRequest: 2, connectionName: `openfactory-${serviceName}`, ...extra,
  });
  let client: Redis | null = null;
  const get = (): Redis => (client ??= make());
  const blocking = new Set<Redis>();
  const group = (cfg.consumer_group as string) || `openfactory-${serviceName}`;
  const consumer = `${hostname()}-${process.pid}`;

  const toIn = (stream: string, id: string, flat: string[]): InMessage => {
    const fields: Row = {};
    for (let i = 0; i < flat.length; i += 2) fields[flat[i]] = flat[i + 1];
    const keys = Object.keys(fields).filter((k) => k !== 'key');
    const raw = keys.length === 1 && keys[0] === 'data' ? String(fields.data) : JSON.stringify(fields);
    return {
      topic: stream, id, key: (fields.key as string) ?? null,
      value: keys.length === 1 && keys[0] === 'data' ? decodeValue(String(fields.data)) : fields, raw, headers: {},
      timestamp: new Date(Number(id.split('-')[0])).toISOString(), meta: { fields },
    };
  };
  const ensureGroup = async (r: Redis, stream: string, g: string) => {
    try { await r.xgroup('CREATE', stream, g, cfg.from_beginning ? '0' : '$', 'MKSTREAM'); }
    catch (e) { if (!String((e as Error).message).includes('BUSYGROUP')) throw e; }
  };

  return {
    async publish(req: PublishRequest) {
      const r = get();
      const ids: string[] = [];
      const maxlen = Number(req.options.max_length ?? cfg.max_length) || 0;
      for (const m of req.messages) {
        const f = m.options.fields;
        const args: string[] = [];
        if (f && typeof f === 'object' && !Array.isArray(f)) for (const [k, v] of Object.entries(f as Row)) args.push(k, encodeValue(v));
        else args.push('data', encodeValue(m.value));
        if (m.key) args.push('key', m.key);
        const trim = maxlen > 0 ? ['MAXLEN', '~', String(maxlen)] : [];
        ids.push(await r.xadd(req.topic, ...trim, '*', ...args));
      }
      return { published: req.messages.length, stream: req.topic, ids };
    },

    async consume(req) {
      const r = get();
      const g = req.options.group ? String(req.options.group) : null;
      if (!g) {
        // Sin grupo: lectura simple desde un id (por defecto, los últimos mensajes).
        const after = req.options.after ? String(req.options.after) : null;
        const rows: [string, string[]][] = after
          ? await r.xrange(req.topic, `(${after}`, '+', 'COUNT', req.limit)
          : (await r.xrevrange(req.topic, '+', '-', 'COUNT', req.limit)).reverse();
        return rows.map(([id, f]) => toIn(req.topic, id, f));
      }
      await ensureGroup(r, req.topic, g);
      const blocker = make();
      try {
        const res = await blocker.xreadgroup('GROUP', g, consumer, 'COUNT', req.limit, ...(req.wait > 0 ? ['BLOCK', req.wait * 1000] : []), 'STREAMS', req.topic, '>');
        const rows: [string, string[]][] = res?.[0]?.[1] ?? [];
        if (req.ack && rows.length) await r.xack(req.topic, g, ...rows.map(([id]) => id));
        return rows.map(([id, f]) => toIn(req.topic, id, f));
      } finally { blocker.disconnect(); }
    },

    async topics() {
      const r = get();
      const out: string[] = [];
      let cursor = '0';
      do {
        const [next, keys] = await r.scan(cursor, 'TYPE', 'stream', 'COUNT', 500);
        out.push(...keys);
        cursor = next;
      } while (cursor !== '0' && out.length < 1000);
      return out.sort();
    },

    async listen(subscriptions: string[], handler: MessageHandler, onError): Promise<ListenHandle> {
      const r = make({ maxRetriesPerRequest: null });
      blocking.add(r);
      let stopping = false;
      let finish!: (e?: Error | void) => void;
      const done = new Promise<Error | void>((res) => { finish = res; });
      for (const s of subscriptions) await ensureGroup(r, s, group);
      // Primero los pendientes de este consumidor (de una ejecución anterior), en una pasada; después los nuevos.
      let pendingFirst = true;
      const lastIds = subscriptions.map(() => '0');
      let lastScan = Date.now();
      void (async () => {
        try {
          while (!stopping) {
            const ids = pendingFirst ? lastIds : subscriptions.map(() => '>');
            const res = await r.xreadgroup('GROUP', group, consumer, 'COUNT', 20, ...(pendingFirst ? [] : ['BLOCK', 5000]), 'STREAMS', ...subscriptions, ...ids);
            let got = 0;
            for (const [stream, rows] of (res ?? []) as [string, [string, string[] | null][]][]) {
              const i = subscriptions.indexOf(stream);
              for (const [id, f] of rows) {
                got++;
                if (pendingFirst && i !== -1) lastIds[i] = id;
                if (!f) { await r.xack(stream, group, id); continue; } // ya no está en el stream
                const out = await handler(toIn(stream, id, f)).catch((e: Error) => ({ ok: false, status: 500, content: null, error: e.message }));
                if (out.ok || onError === 'discard') await r.xack(stream, group, id);
              }
            }
            if (pendingFirst && got === 0) { pendingFirst = false; lastScan = Date.now(); }
            // Cada minuto se reintentan los que fallaron (siguen pendientes porque no se confirmaron).
            if (!pendingFirst && onError === 'retry' && Date.now() - lastScan > 60_000) { pendingFirst = true; lastIds.fill('0'); }
          }
          finish();
        } catch (e) { finish(stopping ? undefined : (e as Error)); }
      })();
      return { done, async stop() { stopping = true; blocking.delete(r); r.disconnect(); } };
    },

    async close() {
      for (const r of blocking) r.disconnect();
      blocking.clear();
      if (client) client.disconnect();
      client = null;
    },
  };
}

export function validateRedis(cfg: Row): void {
  if (!cfg.host) throw new BadRequestException('Host is required.');
}
