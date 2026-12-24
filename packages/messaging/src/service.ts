import {
  BadRequestException, BaseRestService, ForbiddenException, NotFoundException, NotImplementedException, toBool,
  type HandlerContext, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { catalogEntry } from '@openfactory/system';
import { BROKERS, type BrokerType } from './brokers.ts';
import { configHandler, ctxSettings } from './config.ts';
import { LISTENER_HEADER, LISTENER_TOKEN, listenerStatus, topicSegment } from './listeners.ts';
import { stringHeaders, type BrokerClient, type OutMessage } from './types.ts';

/**
 * Servicios de mensajería (Kafka, RabbitMQ, NATS, Redis Streams, SQS y SNS), propios de OpenFactory:
 *   POST {servicio}/publish[/{tópico}]   publica uno o varios mensajes
 *   GET  {servicio}/consume/{cola}        lee mensajes a pedido (RabbitMQ, Redis Streams y SQS)
 *   POST {servicio}/request/{subject}     request/reply (NATS)
 *   GET  {servicio}/topic                 lista tópicos, colas o streams
 *   GET  {servicio}/status                estado de las suscripciones en segundo plano
 *   POST {servicio}/message[/{tópico}]    entrada de los mensajes recibidos; aquí corren los scripts
 * Todo pasa por los roles y por los scripts de eventos, igual que los demás servicios.
 */

type SnsLike = BrokerClient & { dfPublish(topic: string, payload: unknown): Promise<Row>; dfTopics(): Promise<Row[]> };

/** Clientes por servicio para publicar y leer; se cierran al editar o borrar el servicio. */
const clients = new Map<string, { sig: string; client: BrokerClient }>();

export function purgeClients(name?: string): void {
  for (const [k, v] of [...clients]) {
    if (!name || k === name) { clients.delete(k); void v.client.close().catch(() => undefined); }
  }
}

const RESOURCES: Record<string, { label: string; description: string; when: (b: BrokerType) => boolean }> = {
  publish: { label: 'Publish', description: 'Publish one or more messages (POST).', when: () => true },
  consume: { label: 'Consume', description: 'Read messages on demand (GET or POST).', when: (b) => b.canConsume },
  request: { label: 'Request', description: 'Send a request and wait for the reply (POST).', when: (b) => b.canRequest },
  topic: { label: 'Topics', description: 'List the topics, queues or streams (GET).', when: (b) => b.canListTopics },
  status: { label: 'Status', description: 'State of the background subscriptions (GET).', when: (b) => b.canListen },
  message: { label: 'Message', description: 'Entry point of received messages, where event scripts run. Administrators can POST a test message.', when: (b) => b.canListen },
};

export class MessagingService extends BaseRestService {
  constructor(info: ServiceInfo, private broker: BrokerType) { super(info); }

  private async cfg(): Promise<Row> { return ctxSettings(this.ctx, this.info.id, this.broker.spec); }

  private async client(): Promise<{ client: BrokerClient; cfg: Row }> {
    const cfg = await this.cfg();
    const key = this.info.name.toLowerCase();
    const sig = JSON.stringify(cfg);
    const cur = clients.get(key);
    if (cur && cur.sig === sig) return { client: cur.client, cfg };
    if (cur) void cur.client.close().catch(() => undefined);
    const client = this.broker.create(cfg, key);
    clients.set(key, { sig, client });
    return { client, cfg };
  }

  private resourceList(): string[] { return Object.keys(RESOURCES).filter((r) => RESOURCES[r].when(this.broker)); }

  async accessList(ctx: HandlerContext): Promise<string[]> {
    const s = ctx.session;
    const list: string[] = [];
    if (s.getServicePermissions(this.info.name)) list.push('', '*');
    let cfg: Row = {};
    try { cfg = await ctxSettings(ctx, this.info.id, this.broker.spec); } catch { /* sin configuración */ }
    const topics = [cfg.default_topic, ...((cfg.subscriptions as string[] | null) ?? [])].filter(Boolean).map((t) => topicSegment(String(t))).filter(Boolean) as string[];
    for (const r of this.resourceList()) {
      if (!s.getServicePermissions(this.info.name, r)) continue;
      list.push(`${r}/`, `${r}/*`);
      if (['publish', 'consume', 'request', 'message'].includes(r)) for (const t of new Set(topics)) list.push(`${r}/${t}`);
    }
    return list;
  }

  /** Eventos: {servicio}.{recurso}.{verbo} y, con tópico en la ruta, también {servicio}.{recurso}.{tópico}.{verbo}. */
  protected eventTargets(): { name: string; resource: string }[] {
    if (!this.resource) return super.eventTargets();
    const rest = this.resourceParts.slice(1).join('/');
    const base = `${this.info.name}.${this.resource.toLowerCase()}`;
    if (rest && !rest.includes('/') && ['publish', 'consume', 'request', 'message'].includes(this.resource.toLowerCase())) {
      return [{ name: base, resource: rest }, { name: `${base}.${rest}`, resource: rest }];
    }
    return [{ name: base, resource: rest }];
  }

  /** Destino: el de la ruta, el del cuerpo o el de la configuración. */
  private topic(body: Row, cfg: Row, required = true): string {
    const fromPath = this.resourceParts.slice(1).join('/');
    const t = fromPath || body.topic || body.queue || body.subject || body.stream || this.request.param('topic') || this.request.param('queue')
      || this.request.param('subject') || this.request.param('stream') || cfg.default_topic;
    if (!t && required) throw new BadRequestException(`No ${this.broker.topicWord} given. Send it in the path ({service}/${this.resource}/{${this.broker.topicWord}}), as "${this.broker.topicWord}" or set a default in the service.`);
    return t ? String(t) : '';
  }

  private body(): Row {
    const p = this.request.payload;
    return (p && typeof p === 'object' && !Array.isArray(p) ? p : Array.isArray(p) ? { messages: p } : p !== undefined && p !== null && p !== '' ? { message: p } : {}) as Row;
  }

  private messages(body: Row): OutMessage[] {
    const one = (m: unknown): OutMessage => {
      if (m && typeof m === 'object' && !Array.isArray(m) && 'value' in (m as Row)) {
        const { value, key, headers, ...options } = m as Row;
        return { value, key: key === undefined || key === null ? null : String(key), headers: stringHeaders(headers), options };
      }
      return { value: m, key: body.key === undefined || body.key === null ? null : String(body.key), headers: stringHeaders(body.headers), options: {} };
    };
    let list: OutMessage[];
    if (Array.isArray(body.messages)) list = body.messages.map(one);
    else if ('message' in body) list = [one(body.message)];
    else if ('value' in body) list = [one({ value: body.value, key: body.key, headers: body.headers })];
    else throw new BadRequestException('Send "message": <any> or "messages": [{"value": ..., "key": ..., "headers": {...}}].');
    if (!list.length) throw new BadRequestException('There are no messages to publish.');
    if (list.length > 1000) throw new BadRequestException('At most 1000 messages per request.');
    // Los encabezados comunes se agregan a cada mensaje.
    const common = stringHeaders(body.headers);
    for (const m of list) m.headers = { ...common, ...m.headers };
    return list;
  }

  private options(body: Row): Row {
    const skip = new Set(['message', 'messages', 'topic', 'queue', 'subject', 'stream', 'key', 'headers', 'value']);
    return Object.fromEntries(Object.entries(body).filter(([k]) => !skip.has(k)));
  }

  protected async handleGET(): Promise<unknown> {
    if (this.request.paramBool('as_access_list')) return { resource: await this.accessList(this.ctx) };
    const res = this.resource.toLowerCase();
    if (!res) {
      const list = this.resourceList().map((r) => ({ name: r, label: RESOURCES[r].label, description: RESOURCES[r].description }));
      return { resource: this.request.paramBool('as_list') ? list.map((r) => r.name) : list };
    }
    this.known(res);
    if (res === 'consume') return this.consume();
    if (res === 'topic') {
      const { client } = await this.client();
      if (this.info.type === 'aws_sns') return { resource: await (client as SnsLike).dfTopics() };
      return { resource: (await client.topics!()).map((name) => ({ name })) };
    }
    if (res === 'status') {
      const cfg = await this.cfg();
      const st = listenerStatus(this.info.name);
      return st ?? { service: this.info.name, type: this.info.type, state: 'stopped', subscriptions: (cfg.subscriptions as string[] | null) ?? [], received: 0, failed: 0 };
    }
    throw new BadRequestException(`GET is not supported on '${res}'. Use POST.`);
  }

  protected async handlePOST(): Promise<unknown> {
    const res = this.resource.toLowerCase();
    if (!res) return false;
    this.known(res);
    if (res === 'publish') {
      const body = this.body();
      const { client, cfg } = await this.client();
      const topic = this.topic(body, cfg);
      return client.publish({ topic, messages: this.messages(body), options: this.options(body) });
    }
    if (res === 'consume') return this.consume();
    if (res === 'request') {
      const body = this.body();
      const { client, cfg } = await this.client();
      const topic = this.topic(body, cfg);
      const [msg] = this.messages(body);
      const timeout = Number(body.timeout ?? cfg.request_timeout ?? 5) * 1000;
      return client.request!(topic, msg, timeout);
    }
    if (res === 'message') return this.received();
    if (res === 'topic' && this.info.type === 'aws_sns') {
      // Como df-aws: POST {servicio}/topic/{tópico} publica el cuerpo (Message, Subject, MessageAttributes...).
      const name = this.resourceParts.slice(1).join('/');
      if (!name) throw new NotImplementedException('Creating topics is not available. Create them in AWS and publish with {service}/topic/{topic}.');
      if (this.request.payload === undefined || this.request.payload === null || this.request.payload === '') throw new BadRequestException('No data in topic post request.');
      const { client } = await this.client();
      return (client as SnsLike).dfPublish(name, this.request.payload);
    }
    throw new BadRequestException(`POST is not supported on '${res}'.`);
  }

  private known(res: string): void {
    // Recursos de df-aws (SNS) que OpenFactory no implementa.
    if (this.info.type === 'aws_sns' && ['subscription', 'app', 'endpoint'].includes(res)) {
      throw new NotImplementedException(`The '${res}' resource of AWS SNS is not available in OpenFactory. Manage it in AWS.`);
    }
    if (!this.resourceList().includes(res)) {
      if (RESOURCES[res]) throw new BadRequestException(`'${res}' is not supported by ${this.info.type} services.`);
      throw new NotFoundException(`Resource '${this.resource}' not found for service '${this.info.name}'.`);
    }
  }

  private async consume(): Promise<unknown> {
    const body = this.action === 'POST' ? this.body() : {};
    const { client, cfg } = await this.client();
    const topic = this.topic(body, cfg);
    const num = (k: string, def: number) => { const v = body[k] ?? this.request.param(k); return v === undefined || v === null || v === '' ? def : Number(v); };
    const limit = Math.min(Math.max(num('limit', 10), 1), 100);
    const wait = Math.min(Math.max(num('wait', 0), 0), 20);
    const ackRaw = body.ack ?? this.request.param('ack');
    const ack = ackRaw === undefined ? true : toBool(ackRaw);
    const options: Row = { ...this.options(body) };
    for (const k of ['group', 'after']) { const v = this.request.param(k); if (v !== undefined) options[k] = v; }
    return { resource: await client.consume!({ topic, limit, wait, ack, options }) };
  }

  /**
   * POST {servicio}/message: llega cada mensaje de las suscripciones y aquí corren los scripts (pre_process puede
   * responder; post_process cambiar la respuesta). Un administrador puede mandar un mensaje de prueba.
   */
  private async received(): Promise<unknown> {
    const fromListener = this.request.headers[LISTENER_HEADER] === LISTENER_TOKEN;
    if (!fromListener && !this.ctx.session.isSysAdmin) {
      throw new ForbiddenException('Messages arrive from the subscriptions. Only administrators can post a test message.');
    }
    const p = (this.request.payload && typeof this.request.payload === 'object' ? this.request.payload : {}) as Row;
    return { received: true, topic: p.topic ?? (this.resourceParts.slice(1).join('/') || null), id: p.id ?? null, test: !fromListener };
  }
}

export function brokerServiceType(name: string): ServiceTypeDef {
  const e = catalogEntry(name);
  const broker = BROKERS[name];
  return {
    name, label: e?.label ?? name, description: e?.description ?? '', group: e?.group ?? 'Messaging', singleton: false,
    dependenciesRequired: null, subscriptionRequired: null, serviceDefinitionEditable: false,
    config: configHandler(name, broker.spec),
    factory: (info: ServiceInfo) => new MessagingService(info, broker),
  };
}

