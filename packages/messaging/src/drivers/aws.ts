import {
  DeleteMessageBatchCommand, GetQueueUrlCommand, ListQueuesCommand, ReceiveMessageCommand, SendMessageBatchCommand, SQSClient,
  type Message, type MessageAttributeValue,
} from '@aws-sdk/client-sqs';
import { ListTopicsCommand, PublishBatchCommand, PublishCommand, SNSClient, type MessageAttributeValue as SnsAttr, type PublishCommandInput } from '@aws-sdk/client-sns';
import { BadRequestException, InternalServerErrorException, type Row } from '@openfactory/core';
import { decodeValue, encodeValue, type BrokerClient, type InMessage, type ListenHandle, type MessageHandler, type OutMessage, type PublishRequest } from '../types.ts';

function awsOptions(cfg: Row) {
  return {
    region: (cfg.region as string) || 'us-east-1',
    endpoint: (cfg.endpoint as string) || undefined,
    credentials: cfg.key ? { accessKeyId: String(cfg.key), secretAccessKey: String(cfg.secret ?? '') } : undefined,
  };
}

function attributes(h?: Record<string, string>): Record<string, MessageAttributeValue & SnsAttr> | undefined {
  if (!h || !Object.keys(h).length) return undefined;
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k, { DataType: 'String', StringValue: v }]));
}

/** Lotes de hasta 10, el máximo de SendMessageBatch y PublishBatch. */
function chunks<T>(list: T[], size = 10): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function failed(type: string, f: { Id?: string; Message?: string }[] | undefined): void {
  if (f?.length) throw new InternalServerErrorException(`${type}: ${f.length} message(s) failed: ${f.map((x) => x.Message).join('; ')}`);
}

/** Amazon SQS (o compatibles: ElasticMQ, LocalStack, Yandex MQ...) con long polling. */
export function sqsClient(cfg: Row): BrokerClient {
  const sqs = new SQSClient(awsOptions(cfg));
  const urls = new Map<string, string>();
  const controllers = new Set<AbortController>();
  const queueUrl = async (q: string): Promise<string> => {
    if (/^https?:\/\//.test(q)) return q;
    const cached = urls.get(q);
    if (cached) return cached;
    const r = await sqs.send(new GetQueueUrlCommand({ QueueName: q }));
    if (!r.QueueUrl) throw new BadRequestException(`Queue '${q}' not found.`);
    urls.set(q, r.QueueUrl);
    return r.QueueUrl;
  };
  const toIn = (q: string, m: Message): InMessage => {
    const raw = m.Body ?? '';
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(m.MessageAttributes ?? {})) headers[k] = v.StringValue ?? (v.BinaryValue ? Buffer.from(v.BinaryValue).toString('base64') : '');
    const sys = m.Attributes ?? {};
    return {
      topic: q, id: m.MessageId ?? null, key: sys.MessageGroupId ?? null, value: decodeValue(raw), raw, headers,
      timestamp: sys.SentTimestamp ? new Date(Number(sys.SentTimestamp)).toISOString() : null,
      meta: { receipt_handle: m.ReceiptHandle, receive_count: Number(sys.ApproximateReceiveCount ?? 1), attributes: sys },
    };
  };
  const receive = async (q: string, max: number, wait: number, signal?: AbortSignal) => {
    const r = await sqs.send(new ReceiveMessageCommand({
      QueueUrl: await queueUrl(q), MaxNumberOfMessages: Math.min(Math.max(max, 1), 10), WaitTimeSeconds: Math.min(Math.max(wait, 0), 20),
      VisibilityTimeout: cfg.visibility_timeout ? Number(cfg.visibility_timeout) : undefined,
      MessageAttributeNames: ['All'], MessageSystemAttributeNames: ['All'],
    }), { abortSignal: signal });
    return r.Messages ?? [];
  };
  const remove = async (q: string, list: Message[]) => {
    if (!list.length) return;
    await sqs.send(new DeleteMessageBatchCommand({ QueueUrl: await queueUrl(q), Entries: list.map((m, i) => ({ Id: String(i), ReceiptHandle: m.ReceiptHandle! })) }));
  };

  return {
    async publish(req: PublishRequest) {
      const url = await queueUrl(req.topic);
      const fifo = url.endsWith('.fifo');
      const ids: string[] = [];
      for (const part of chunks(req.messages)) {
        const r = await sqs.send(new SendMessageBatchCommand({
          QueueUrl: url,
          Entries: part.map((m: OutMessage, i) => ({
            Id: String(i), MessageBody: encodeValue(m.value), MessageAttributes: attributes(m.headers),
            DelaySeconds: m.options.delay_seconds !== undefined ? Number(m.options.delay_seconds) : req.options.delay_seconds !== undefined ? Number(req.options.delay_seconds) : undefined,
            MessageGroupId: fifo ? String(m.options.group_id ?? m.key ?? req.options.group_id ?? 'default') : undefined,
            MessageDeduplicationId: fifo && m.options.deduplication_id ? String(m.options.deduplication_id) : undefined,
          })),
        }));
        failed('SQS', r.Failed);
        ids.push(...(r.Successful ?? []).map((s) => s.MessageId ?? ''));
      }
      return { published: req.messages.length, queue: req.topic, ids };
    },

    async consume(req) {
      const out: Message[] = [];
      const until = Date.now() + req.wait * 1000;
      while (out.length < req.limit) {
        const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
        const got = await receive(req.topic, req.limit - out.length, out.length ? 0 : left);
        if (!got.length) break;
        out.push(...got);
      }
      if (req.ack) for (const part of chunks(out)) await remove(req.topic, part);
      return out.map((m) => toIn(req.topic, m));
    },

    async topics() {
      const r = await sqs.send(new ListQueuesCommand({ MaxResults: 1000 }));
      return (r.QueueUrls ?? []).map((u) => u.split('/').pop() ?? u).sort();
    },

    async listen(subscriptions: string[], handler: MessageHandler, onError): Promise<ListenHandle> {
      const ac = new AbortController();
      controllers.add(ac);
      for (const q of subscriptions) await queueUrl(q); // falla rápido si no existe
      let finish!: (e?: Error | void) => void;
      const done = new Promise<Error | void>((r) => { finish = r; });
      const loop = async (q: string) => {
        while (!ac.signal.aborted) {
          const list = await receive(q, 10, Number(cfg.wait_time ?? 20), ac.signal);
          const ok: Message[] = [];
          for (const m of list) {
            const r = await handler(toIn(q, m)).catch((e: Error) => ({ ok: false, status: 500, content: null, error: e.message }));
            // Sin borrar, SQS lo vuelve a entregar cuando vence el visibility timeout (o lo manda a su DLQ).
            if (r.ok || onError === 'discard') ok.push(m);
          }
          await remove(q, ok);
        }
      };
      Promise.all(subscriptions.map(loop)).then(() => finish(), (e: Error) => finish(ac.signal.aborted ? undefined : e));
      return { done, async stop() { controllers.delete(ac); ac.abort(); } };
    },

    async close() {
      for (const ac of controllers) ac.abort();
      controllers.clear();
      sqs.destroy();
    },
  };
}

/** Amazon SNS: solo publica (para recibir, suscribe una cola SQS o un webhook de OpenFactory al tópico). */
export function snsClient(cfg: Row): BrokerClient & { dfPublish(topic: string, payload: unknown): Promise<Row>; dfTopics(): Promise<Row[]> } {
  const sns = new SNSClient(awsOptions(cfg));
  const arns = new Map<string, string>();
  const listTopics = async (): Promise<string[]> => {
    const out: string[] = [];
    let next: string | undefined;
    do {
      const r = await sns.send(new ListTopicsCommand({ NextToken: next }));
      out.push(...(r.Topics ?? []).map((t) => t.TopicArn ?? '').filter(Boolean));
      next = r.NextToken;
    } while (next && out.length < 5000);
    return out;
  };
  const topicArn = async (t: string): Promise<string> => {
    if (t.startsWith('arn:')) return t;
    const cached = arns.get(t);
    if (cached) return cached;
    const arn = (await listTopics()).find((a) => a.split(':').pop() === t);
    if (!arn) throw new BadRequestException(`Topic '${t}' not found.`);
    arns.set(t, arn);
    return arn;
  };
  return {
    async publish(req: PublishRequest) {
      const arn = await topicArn(req.topic);
      const fifo = arn.endsWith('.fifo');
      const ids: string[] = [];
      for (const part of chunks(req.messages)) {
        const r = await sns.send(new PublishBatchCommand({
          TopicArn: arn,
          PublishBatchRequestEntries: part.map((m, i) => ({
            Id: String(i), Message: encodeValue(m.value), MessageAttributes: attributes(m.headers),
            Subject: (m.options.subject ?? req.options.subject ?? undefined) as string | undefined,
            MessageGroupId: fifo ? String(m.options.group_id ?? m.key ?? req.options.group_id ?? 'default') : undefined,
            MessageDeduplicationId: fifo && m.options.deduplication_id ? String(m.options.deduplication_id) : undefined,
          })),
        }));
        failed('SNS', r.Failed);
        ids.push(...(r.Successful ?? []).map((s) => s.MessageId ?? ''));
      }
      return { published: req.messages.length, topic_arn: arn, ids };
    },
    async topics() { return (await listTopics()).sort(); },
    /** POST {servicio}/topic/{tópico} de DreamFactory (df-aws): Message (texto u objeto) y los demás campos de Publish. */
    async dfPublish(topic: string, payload: unknown) {
      const data: Row = {};
      if (payload && typeof payload === 'object' && !Array.isArray(payload) && (payload as Row).Message !== undefined) {
        Object.assign(data, payload);
        if (typeof data.Message === 'object') {
          data.Message = JSON.stringify(data.Message);
          data.MessageStructure ??= 'json';
        }
      } else if (payload && typeof payload === 'object') {
        data.Message = JSON.stringify(payload);
        data.MessageStructure = 'json';
      } else data.Message = String(payload ?? '');
      delete data.TargetArn;
      data.TopicArn = await topicArn(topic);
      const r = await sns.send(new PublishCommand(data as unknown as PublishCommandInput));
      return { MessageId: r.MessageId };
    },
    /** GET {servicio}/topic de DreamFactory: [{TopicArn, Topic}]. */
    async dfTopics() { return (await listTopics()).map((a) => ({ TopicArn: a, Topic: a.split(':').pop() })); },
    async close() { sns.destroy(); },
  };
}

export function validateAws(cfg: Row): void {
  if (cfg.key && !cfg.secret) throw new BadRequestException('A secret key is required with an access key.');
}
