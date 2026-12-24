import amqp, { type Channel, type ChannelModel, type ConfirmChannel, type ConsumeMessage, type GetMessage } from 'amqplib';
import { BadRequestException, type Row } from '@openfactory/core';
import { decodeValue, encodeValue, stringHeaders, type BrokerClient, type InMessage, type ListenHandle, type MessageHandler, type PublishRequest } from '../types.ts';

/** RabbitMQ (AMQP 0-9-1) con amqplib. Sin exchange se publica directo a la cola (exchange por defecto). */
export function rabbitClient(cfg: Row, serviceName: string): BrokerClient {
  const url = (): string => {
    const u = new URL(String(cfg.url || 'amqp://localhost'));
    if (cfg.username) u.username = encodeURIComponent(String(cfg.username));
    if (cfg.password) u.password = encodeURIComponent(String(cfg.password));
    return u.toString();
  };
  let conn: ChannelModel | null = null;
  let connecting: Promise<ChannelModel> | null = null;
  let pubChannel: ConfirmChannel | null = null;
  const listeners = new Set<ChannelModel>();
  const declare = cfg.declare_queues !== false;

  const connect = async (): Promise<ChannelModel> => {
    const c = await amqp.connect(url(), { clientProperties: { connection_name: `openfactory-${serviceName}` } });
    c.on('error', (e: Error) => console.error(`rabbitmq (${serviceName}): ${e.message}`));
    return c;
  };
  const publisher = async (): Promise<ConfirmChannel> => {
    if (pubChannel) return pubChannel;
    connecting ??= connect().then((c) => {
      c.on('close', () => { conn = null; pubChannel = null; connecting = null; });
      conn = c;
      return c;
    }, (e) => { connecting = null; throw e; });
    const c = await connecting;
    const ch = await c.createConfirmChannel();
    ch.on('close', () => { pubChannel = null; });
    ch.on('error', () => { pubChannel = null; });
    pubChannel = ch;
    return ch;
  };
  const toIn = (queue: string, m: ConsumeMessage | GetMessage): InMessage => {
    const raw = m.content.toString('utf8');
    const p = m.properties;
    return {
      topic: queue, id: p.messageId ? String(p.messageId) : null, key: m.fields.routingKey || null,
      value: decodeValue(raw), raw, headers: stringHeaders(p.headers),
      timestamp: p.timestamp ? new Date(Number(p.timestamp) * 1000).toISOString() : null,
      meta: {
        exchange: m.fields.exchange, routing_key: m.fields.routingKey, redelivered: m.fields.redelivered,
        delivery_tag: m.fields.deliveryTag, content_type: p.contentType ?? null, correlation_id: p.correlationId ?? null,
        reply_to: p.replyTo ?? null, priority: p.priority ?? null,
      },
    };
  };

  return {
    async publish(req: PublishRequest) {
      const ch = await publisher();
      const exchange = String(req.options.exchange ?? cfg.default_exchange ?? '');
      const routingKey = String(req.options.routing_key ?? req.topic ?? '');
      if (!exchange && !routingKey) throw new BadRequestException('Send "queue" (or "topic"), or an "exchange" and "routing_key".');
      if (!exchange && declare) await ch.assertQueue(routingKey, { durable: true });
      for (const m of req.messages) {
        const body = encodeValue(m.value);
        ch.publish(exchange, String(m.options.routing_key ?? routingKey), Buffer.from(body), {
          persistent: m.options.persistent !== false && req.options.persistent !== false,
          contentType: typeof m.value === 'string' ? 'text/plain' : 'application/json',
          headers: m.headers, messageId: (m.key ?? undefined) as string | undefined,
          priority: m.options.priority !== undefined ? Number(m.options.priority) : undefined,
          correlationId: (m.options.correlation_id as string | undefined) ?? undefined,
          replyTo: (m.options.reply_to as string | undefined) ?? undefined,
          expiration: m.options.expiration !== undefined ? String(m.options.expiration) : undefined,
          timestamp: Math.floor(Date.now() / 1000),
        });
      }
      await ch.waitForConfirms();
      return { published: req.messages.length, exchange: exchange || null, routing_key: routingKey };
    },

    async consume(req) {
      const c = await connect();
      try {
        const ch = await c.createChannel();
        if (declare) await ch.assertQueue(req.topic, { durable: true }); else await ch.checkQueue(req.topic);
        const out: InMessage[] = [];
        const until = Date.now() + req.wait * 1000;
        while (out.length < req.limit) {
          const m = await ch.get(req.topic, { noAck: false });
          if (!m) {
            if (Date.now() >= until) break;
            await new Promise((r) => setTimeout(r, 200));
            continue;
          }
          out.push(toIn(req.topic, m));
          if (req.ack) ch.ack(m); else ch.nack(m, false, true);
        }
        await ch.close();
        return out;
      } finally { await c.close().catch(() => undefined); }
    },

    async listen(subscriptions: string[], handler: MessageHandler, onError): Promise<ListenHandle> {
      const c = await connect();
      listeners.add(c);
      let finish!: (e?: Error | void) => void;
      const done = new Promise<Error | void>((r) => { finish = r; });
      let stopping = false;
      c.on('close', (e?: Error) => { listeners.delete(c); finish(stopping ? undefined : e ?? new Error('Connection closed')); });
      const ch: Channel = await c.createChannel();
      await ch.prefetch(Number(cfg.prefetch) || 10);
      for (const q of subscriptions) {
        if (declare) await ch.assertQueue(q, { durable: true }); else await ch.checkQueue(q);
        await ch.consume(q, (m) => {
          if (!m) return;
          // Con "retry" vuelve a la cola tras una pausa corta (para no girar en un mensaje que siempre falla);
          // con "discard" se descarta (o va a la dead-letter exchange de la cola, si tiene una).
          const fail = () => { if (onError === 'retry') setTimeout(() => { try { ch.nack(m, false, true); } catch { /* canal cerrado */ } }, 1000); else ch.nack(m, false, false); };
          void handler(toIn(q, m)).then((r) => { if (r.ok) ch.ack(m); else fail(); }, fail);
        });
      }
      return { done, async stop() { stopping = true; await c.close().catch(() => undefined); } };
    },

    async close() {
      for (const c of listeners) await c.close().catch(() => undefined);
      listeners.clear();
      if (conn) await conn.close().catch(() => undefined);
      conn = null; pubChannel = null; connecting = null;
    },
  };
}

export function validateRabbit(cfg: Row): void {
  try {
    const u = new URL(String(cfg.url ?? ''));
    if (!['amqp:', 'amqps:'].includes(u.protocol)) throw new Error();
  } catch { throw new BadRequestException('URL must look like amqp://host:5672/vhost (or amqps:// for TLS).'); }
}
