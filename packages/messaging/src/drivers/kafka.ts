import { Kafka, logLevel, type Consumer, type Producer, type SASLOptions } from 'kafkajs';
import { BadRequestException, type Row } from '@openfactory/core';
import { decodeValue, encodeValue, stringHeaders, type BrokerClient, type ListenHandle, type MessageHandler, type PublishRequest } from '../types.ts';

/** Apache Kafka con kafkajs (JavaScript puro, sin binarios nativos). */
export function kafkaClient(cfg: Row, serviceName: string): BrokerClient {
  const brokers = (cfg.brokers as string[] | null) ?? [];
  let sasl: SASLOptions | undefined;
  if (cfg.sasl_mechanism) {
    sasl = { mechanism: String(cfg.sasl_mechanism) as 'plain', username: String(cfg.username ?? ''), password: String(cfg.password ?? '') };
  }
  const kafka = new Kafka({
    clientId: (cfg.client_id as string) || `openfactory-${serviceName}`,
    brokers,
    ssl: !!cfg.ssl,
    sasl,
    connectionTimeout: 5000,
    logLevel: logLevel.ERROR,
    logCreator: () => ({ level, log }) => {
      if (level <= logLevel.ERROR) console.error(`kafka (${serviceName}): ${log.message}`);
    },
  });
  let producer: Producer | null = null;
  let producing: Promise<Producer> | null = null;
  const consumers = new Set<Consumer>();

  const getProducer = (): Promise<Producer> => {
    if (producer) return Promise.resolve(producer);
    producing ??= (async () => {
      const p = kafka.producer({ allowAutoTopicCreation: true });
      p.on(p.events.DISCONNECT, () => { producer = null; producing = null; });
      try { await p.connect(); } catch (e) { producing = null; throw e; }
      producer = p;
      return p;
    })();
    return producing;
  };

  return {
    async publish(req: PublishRequest) {
      const p = await getProducer();
      const acks = req.options.acks === undefined || req.options.acks === null ? -1 : Number(req.options.acks);
      const meta = await p.send({
        topic: req.topic,
        acks,
        messages: req.messages.map((m) => ({
          key: m.key ?? null,
          value: encodeValue(m.value),
          headers: m.headers,
          partition: m.options.partition !== undefined && m.options.partition !== null ? Number(m.options.partition) : undefined,
        })),
      });
      return { published: req.messages.length, topic: req.topic, partitions: meta.map((r) => ({ partition: r.partition, offset: r.baseOffset ?? null })) };
    },

    async topics() {
      const admin = kafka.admin();
      await admin.connect();
      try { return (await admin.listTopics()).filter((t) => !t.startsWith('__')).sort(); } finally { await admin.disconnect(); }
    },

    async listen(subscriptions: string[], handler: MessageHandler, onError): Promise<ListenHandle> {
      const consumer = kafka.consumer({ groupId: (cfg.consumer_group as string) || `openfactory-${serviceName}`, retry: { retries: 5 } });
      consumers.add(consumer);
      let finish!: (e?: Error) => void;
      const done = new Promise<Error | void>((r) => { finish = r; });
      consumer.on(consumer.events.CRASH, (e) => { if (!e.payload.restart) finish(e.payload.error); });
      await consumer.connect();
      for (const t of subscriptions) {
        // Un nombre entre barras es una expresión regular: /pedidos\..*/
        const m = /^\/(.+)\/$/.exec(t);
        await consumer.subscribe({ topic: m ? new RegExp(m[1]) : t, fromBeginning: !!cfg.from_beginning });
      }
      await consumer.run({
        eachMessage: async ({ topic, partition, message }) => {
          const raw = message.value ? message.value.toString('utf8') : '';
          const r = await handler({
            topic, id: `${topic}/${partition}/${message.offset}`, key: message.key ? message.key.toString('utf8') : null,
            value: decodeValue(raw), raw, headers: stringHeaders(message.headers),
            timestamp: message.timestamp ? new Date(Number(message.timestamp)).toISOString() : null,
            meta: { partition, offset: message.offset },
          });
          // Al lanzar, kafkajs no confirma el offset y vuelve a entregar el mensaje.
          if (!r.ok && onError === 'retry') throw new Error(r.error ?? `Script answered ${r.status}`);
        },
      });
      return {
        done,
        async stop() { consumers.delete(consumer); await consumer.disconnect().catch(() => undefined); finish(); },
      };
    },

    async close() {
      for (const c of consumers) await c.disconnect().catch(() => undefined);
      consumers.clear();
      if (producer) await producer.disconnect().catch(() => undefined);
      producer = null;
    },
  };
}

export function validateKafka(cfg: Row): void {
  if (!Array.isArray(cfg.brokers) || !cfg.brokers.length) throw new BadRequestException('At least one broker (host:port) is required.');
  const mech = cfg.sasl_mechanism ? String(cfg.sasl_mechanism) : '';
  if (mech && !['plain', 'scram-sha-256', 'scram-sha-512'].includes(mech)) throw new BadRequestException('SASL mechanism must be plain, scram-sha-256 or scram-sha-512.');
  if (mech && !cfg.username) throw new BadRequestException('A username is required for SASL.');
}
