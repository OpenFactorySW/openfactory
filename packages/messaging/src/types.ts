import type { Row } from '@openfactory/core';

/** Un mensaje para publicar. value se manda tal cual si es texto; si no, como JSON. */
export interface OutMessage {
  value: unknown;
  key?: string | null;
  headers?: Record<string, string>;
  /** Opciones propias de cada broker (partition, priority, group_id, delay_seconds, subject...). */
  options: Row;
}

/** Lo que recibe el script en event.request.payload por cada mensaje. */
export interface InMessage {
  service?: string;
  type?: string;
  /** Tópico, cola, subject o stream del que vino. */
  topic: string;
  id: string | null;
  key: string | null;
  /** Contenido: JSON ya convertido si lo era; si no, texto. */
  value: unknown;
  /** Contenido original como texto. */
  raw: string;
  headers: Record<string, string>;
  timestamp: string | null;
  /** Datos propios del broker (partition, offset, delivery_tag, receive_count...). */
  meta: Row;
  /** NATS: subject de respuesta (request/reply). */
  reply_to?: string | null;
}

export interface PublishRequest {
  topic: string;
  messages: OutMessage[];
  options: Row;
}

export interface ConsumeRequest {
  topic: string;
  limit: number;
  /** Segundos de espera si no hay mensajes. */
  wait: number;
  /** true: confirma (borra) lo leído; false: solo mira y lo devuelve a la cola. */
  ack: boolean;
  options: Row;
}

/** Resultado de procesar un mensaje recibido por una suscripción. */
export interface Delivery { ok: boolean; status: number; content: unknown; error?: string }
export type MessageHandler = (m: InMessage) => Promise<Delivery>;

export interface ListenHandle { stop(): Promise<void>; /** Se resuelve con un error si la conexión se cae. */ done: Promise<Error | void> }

/** Cliente de un broker para un servicio (uno por servicio, se cierra al editarlo o borrarlo). */
export interface BrokerClient {
  publish(req: PublishRequest): Promise<Row>;
  consume?(req: ConsumeRequest): Promise<InMessage[]>;
  topics?(): Promise<string[]>;
  /** NATS: request/reply. */
  request?(topic: string, msg: OutMessage, timeoutMs: number): Promise<InMessage>;
  /** Escucha las suscripciones; cada mensaje pasa por handler (que corre los scripts). */
  listen?(subscriptions: string[], handler: MessageHandler, onError: 'retry' | 'discard'): Promise<ListenHandle>;
  close(): Promise<void>;
}

export function encodeValue(v: unknown): string {
  if (typeof v === 'string') return v;
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  return JSON.stringify(v ?? null);
}

export function decodeValue(raw: string): unknown {
  const s = raw.trim();
  if (s && ('{['.includes(s[0]) || s === 'true' || s === 'false' || s === 'null' || /^-?\d/.test(s) || s[0] === '"')) {
    try { return JSON.parse(s); } catch { /* texto */ }
  }
  return raw;
}

export function stringHeaders(h: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (h && typeof h === 'object' && !Array.isArray(h)) {
    for (const [k, v] of Object.entries(h as Row)) if (v !== undefined && v !== null) out[k] = typeof v === 'string' ? v : Buffer.isBuffer(v) ? v.toString('utf8') : JSON.stringify(v);
  }
  return out;
}
