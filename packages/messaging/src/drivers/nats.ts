import { connect, headers as natsHeaders, type Msg, type MsgHdrs, type NatsConnection } from '@nats-io/transport-node';
import { jetstream } from '@nats-io/jetstream';
import { BadRequestException, type Row } from '@openfactory/core';
import { decodeValue, encodeValue, type BrokerClient, type InMessage, type ListenHandle, type MessageHandler, type OutMessage, type PublishRequest } from '../types.ts';

/**
 * NATS con @nats-io/transport-node. Publica en NATS core o, con JetStream activo, con confirmación del stream.
 * Las suscripciones usan NATS core (con queue group opcional); si el mensaje trae subject de respuesta
 * (request/reply), se responde con lo que devuelva el script.
 */
export function natsClient(cfg: Row, serviceName: string): BrokerClient {
  let nc: NatsConnection | null = null;
  let connecting: Promise<NatsConnection> | null = null;
  const subs = new Set<NatsConnection>();

  const open = () => connect({
    servers: (cfg.servers as string[] | null)?.length ? (cfg.servers as string[]) : ['nats://localhost:4222'],
    name: `openfactory-${serviceName}`,
    token: (cfg.token as string) || undefined,
    user: (cfg.username as string) || undefined,
    pass: (cfg.password as string) || undefined,
    timeout: 5000,
  });
  const conn = async (): Promise<NatsConnection> => {
    if (nc && !nc.isClosed()) return nc;
    connecting ??= open().then((c) => { nc = c; connecting = null; void c.closed().then(() => { if (nc === c) nc = null; }); return c; }, (e) => { connecting = null; throw e; });
    return connecting;
  };
  const hdrs = (h?: Record<string, string>): MsgHdrs | undefined => {
    if (!h || !Object.keys(h).length) return undefined;
    const out = natsHeaders();
    for (const [k, v] of Object.entries(h)) out.set(k, v);
    return out;
  };
  const toIn = (m: Msg): InMessage => {
    const raw = m.string();
    const headers: Record<string, string> = {};
    if (m.headers) for (const [k, v] of m.headers) headers[k] = v.join(',');
    return { topic: m.subject, id: null, key: null, value: decodeValue(raw), raw, headers, timestamp: new Date().toISOString(), meta: { sid: m.sid }, reply_to: m.reply ?? null };
  };

  return {
    async publish(req: PublishRequest) {
      const c = await conn();
      const useJs = req.options.jetstream !== undefined ? !!req.options.jetstream : !!cfg.jetstream;
      if (useJs) {
        const js = jetstream(c);
        const acks = [];
        for (const m of req.messages) {
          const a = await js.publish(req.topic, encodeValue(m.value), { headers: hdrs(m.headers), msgID: m.key ?? undefined });
          acks.push({ stream: a.stream, seq: a.seq, duplicate: a.duplicate });
        }
        return { published: req.messages.length, subject: req.topic, jetstream: acks };
      }
      for (const m of req.messages) c.publish(req.topic, encodeValue(m.value), { headers: hdrs(m.headers) });
      await c.flush();
      return { published: req.messages.length, subject: req.topic };
    },

    async request(topic: string, msg: OutMessage, timeoutMs: number) {
      const c = await conn();
      const r = await c.request(topic, encodeValue(msg.value), { timeout: timeoutMs, headers: hdrs(msg.headers) });
      return toIn(r);
    },

    async listen(subscriptions: string[], handler: MessageHandler): Promise<ListenHandle> {
      const c = await open();
      subs.add(c);
      let stopping = false;
      const done = c.closed().then((e) => { subs.delete(c); return stopping ? undefined : e ?? new Error('Connection closed'); });
      for (const subject of subscriptions) {
        const sub = c.subscribe(subject, { queue: (cfg.queue_group as string) || undefined });
        void (async () => {
          for await (const m of sub) {
            const r = await handler(toIn(m)).catch((e: Error) => ({ ok: false, status: 500, content: { error: { message: e.message } } }));
            if (m.reply) m.respond(encodeValue(r.content ?? null));
          }
        })();
      }
      return { done, async stop() { stopping = true; await c.drain().catch(() => c.close()); } };
    },

    async close() {
      for (const c of subs) await c.close().catch(() => undefined);
      subs.clear();
      if (nc) await nc.drain().catch(() => undefined);
      nc = null;
    },
  };
}

export function validateNats(cfg: Row): void {
  for (const s of (cfg.servers as string[] | null) ?? []) {
    if (!/^(nats|tls|ws|wss):\/\/|^[\w.-]+(:\d+)?$/.test(s)) throw new BadRequestException(`Invalid NATS server '${s}'. Use nats://host:4222.`);
  }
}
