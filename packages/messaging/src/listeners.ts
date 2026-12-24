import { randomBytes } from 'node:crypto';
import {
  RequestorTypes, SessionContext, internalRequest, setSessionData, toBool, type HandlerContext, type Platform, type Row,
} from '@openfactory/core';
import { BROKERS } from './brokers.ts';
import { readRaw, settings } from './config.ts';
import type { BrokerClient, Delivery, InMessage, ListenHandle } from './types.ts';

/**
 * Suscripciones en segundo plano: por cada servicio de mensajería activo con suscripciones, una conexión que
 * recibe los mensajes y los pasa por POST {servicio}/message/{tópico} (llamada interna), para que corran los
 * scripts de eventos {servicio}.message.post.pre_process, {servicio}.message.{tópico}.post.pre_process, etc.
 * Se reconcilia cada 15 segundos y al editar un servicio; si la conexión se cae, se reintenta con espera creciente.
 */

/** Marca las llamadas internas de las suscripciones (nadie de afuera conoce el valor). */
export const LISTENER_HEADER = 'x-openfactory-listener';
export const LISTENER_TOKEN = randomBytes(24).toString('hex');

export interface ListenerStatus {
  service: string;
  type: string;
  state: 'connecting' | 'listening' | 'error' | 'stopped';
  subscriptions: string[];
  received: number;
  failed: number;
  since: string | null;
  last_message_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  restarts: number;
}

interface Running {
  sig: string;
  client: BrokerClient | null;
  handle: ListenHandle | null;
  timer: NodeJS.Timeout | null;
  stopped: boolean;
  attempt: number;
}

const status = new Map<string, ListenerStatus>();
const running = new Map<string, Running>();

export function listenerStatus(name: string): ListenerStatus | null { return status.get(name.toLowerCase()) ?? null; }

/** Nombre seguro para usar el tópico en la ruta (y en el nombre del evento). */
export function topicSegment(topic: string): string | null {
  const t = topic.includes('/') ? topic.split('/').pop() ?? '' : topic;
  return /^[\w.\-:*>]+$/.test(t) ? t : null;
}

async function sessionFor(platform: Platform, appId: number | null): Promise<SessionContext> {
  const s = new SessionContext();
  if (appId) {
    await setSessionData(platform, s, appId, null);
    const app = await platform.db('app').select('api_key').where('id', appId).first();
    if (app?.api_key) s.apiKey = String(app.api_key);
  } else {
    // Sin app: solo los lookups globales.
    await setSessionData(platform, s, null, null);
  }
  return s;
}

/** Pasa un mensaje por la API interna para que corran los scripts. */
export async function deliver(platform: Platform, session: SessionContext, service: string, type: string, m: InMessage): Promise<Delivery> {
  const ctx: HandlerContext = {
    platform, session, db: platform.db, baseUrl: platform.localUrl,
    requestUrl: `${platform.localUrl}/${platform.config.apiRoutePrefix}/v2/${service}/message`,
  };
  const seg = topicSegment(m.topic);
  const res = await internalRequest(ctx, 'POST', `${service}/message${seg ? `/${seg}` : ''}`, { ...m, service, type }, {
    requestor: RequestorTypes.API, skipAccessCheck: true, headers: { [LISTENER_HEADER]: LISTENER_TOKEN },
  });
  const ok = res.status < 400;
  const content = res.content as Row | null;
  return { ok, status: res.status, content: res.content, error: ok ? undefined : String((content?.error as Row | undefined)?.message ?? `HTTP ${res.status}`) };
}

async function stopRun(name: string): Promise<void> {
  const r = running.get(name);
  if (!r) return;
  r.stopped = true;
  if (r.timer) clearTimeout(r.timer);
  running.delete(name);
  await r.handle?.stop().catch(() => undefined);
  await r.client?.close().catch(() => undefined);
}

async function startRun(platform: Platform, row: Row, sig: string, prev?: Running): Promise<void> {
  const name = String(row.name).toLowerCase();
  const type = String(row.type);
  const broker = BROKERS[type];
  const run: Running = { sig, client: null, handle: null, timer: null, stopped: false, attempt: prev?.attempt ?? 0 };
  running.set(name, run);
  const st: ListenerStatus = status.get(name) ?? {
    service: name, type, state: 'connecting', subscriptions: [], received: 0, failed: 0, since: null,
    last_message_at: null, last_error: null, last_error_at: null, restarts: 0,
  };
  st.type = type;
  st.state = 'connecting';
  status.set(name, st);
  const fail = (e: Error | string) => {
    if (run.stopped) return;
    st.state = 'error';
    st.last_error = typeof e === 'string' ? e : e.message;
    st.last_error_at = new Date().toISOString();
    console.error(`messaging: la suscripción de "${name}" falló: ${st.last_error}`);
    // Reintento con espera creciente: 5 s, 10 s, 20 s... hasta 2 minutos.
    const delay = Math.min(5000 * 2 ** run.attempt, 120_000);
    run.attempt++;
    void run.handle?.stop().catch(() => undefined);
    void run.client?.close().catch(() => undefined);
    run.timer = setTimeout(() => {
      if (run.stopped || running.get(name) !== run) return;
      st.restarts++;
      void startRun(platform, row, sig, run);
    }, delay);
  };
  try {
    const raw = await readRaw(platform.db, Number(row.id));
    const appId = raw.app_id ? Number(raw.app_id) : null;
    let session = await sessionFor(platform, appId);
    let sessionAt = Date.now();
    const cfg = await settings(platform.db, platform.config.appKey, Number(row.id), broker.spec, session);
    const subs = (cfg.subscriptions as string[] | null) ?? [];
    st.subscriptions = subs;
    run.client = broker.create(cfg, name);
    const onError = cfg.on_error === 'discard' ? 'discard' : 'retry';
    run.handle = await run.client.listen!(subs, async (m) => {
      // El rol y los lookups de la app se releen cada 5 minutos.
      if (Date.now() - sessionAt > 300_000) { session = await sessionFor(platform, appId); sessionAt = Date.now(); }
      st.received++;
      st.last_message_at = new Date().toISOString();
      const r = await deliver(platform, session, name, type, m).catch((e: Error) => ({ ok: false, status: 500, content: null, error: e.message }) as Delivery);
      if (!r.ok) {
        st.failed++;
        st.last_error = `${m.topic}: ${r.error ?? r.status}`;
        st.last_error_at = new Date().toISOString();
      }
      return r;
    }, onError);
    if (run.stopped) { await run.handle.stop(); await run.client.close(); return; }
    st.state = 'listening';
    st.since = new Date().toISOString();
    run.attempt = 0;
    void run.handle.done.then((e) => { if (!run.stopped) fail(e ?? 'Connection closed'); });
  } catch (e) {
    fail(e as Error);
  }
}

/** Arranca, reinicia o detiene las suscripciones según la configuración guardada. */
export async function reconcile(platform: Platform): Promise<void> {
  const types = Object.values(BROKERS).filter((b) => b.canListen).map((b) => b.name);
  let rows: Row[];
  try { rows = (await platform.db('service').select('id', 'name', 'type', 'is_active', 'config').whereIn('type', types)) as Row[]; }
  catch { return; }
  const wanted = new Map<string, { row: Row; sig: string }>();
  for (const row of rows) {
    if (!toBool(row.is_active)) continue;
    let cfg: Row = {};
    try { cfg = typeof row.config === 'string' ? JSON.parse(row.config || '{}') : (row.config as Row) ?? {}; } catch { /* vacío */ }
    const subs = Array.isArray(cfg.subscriptions) ? cfg.subscriptions.filter(Boolean) : [];
    if (!subs.length) continue;
    wanted.set(String(row.name).toLowerCase(), { row, sig: `${row.id}|${row.type}|${JSON.stringify(cfg)}` });
  }
  for (const name of [...running.keys()]) {
    const w = wanted.get(name);
    if (!w || w.sig !== running.get(name)!.sig) await stopRun(name);
  }
  for (const name of [...status.keys()]) {
    if (!wanted.has(name)) status.delete(name);
  }
  for (const [name, w] of wanted) {
    if (running.has(name)) continue;
    await startRun(platform, w.row, w.sig);
  }
}

/** Arranca las suscripciones. Devuelve la función para detenerlas al apagar el servidor. */
export function startMessageListeners(platform: Platform): () => Promise<void> {
  let busy = false;
  let again = false;
  const tick = async () => {
    if (busy) { again = true; return; }
    busy = true;
    try { await reconcile(platform); } catch (e) { console.error(`messaging: ${(e as Error).message}`); }
    busy = false;
    if (again) { again = false; void tick(); }
  };
  void tick();
  const timer = setInterval(() => void tick(), 15_000);
  timer.unref();
  // Al crear, editar o borrar un servicio: se reconcilia en cuanto termina de guardarse (el evento final de
  // system/service corre después de responder, con la transacción ya confirmada).
  const soon = () => { setTimeout(() => void tick(), 100).unref(); };
  platform.services.onPurge(soon);
  platform.events.on(/^system\.service(\.|$)/, (ev) => { if (ev.final && ev.request.method !== 'GET') soon(); });
  return async () => {
    clearInterval(timer);
    for (const name of [...running.keys()]) await stopRun(name);
  };
}
