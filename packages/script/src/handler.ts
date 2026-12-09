import { ServiceResponse, toBool, type ApiEvent, type HandlerContext, type Platform, type Row } from '@openfactory/core';
import { onEventScriptChange } from '@openfactory/system';
import { handleScript, isEmpty } from './runner.ts';
import { loadStoredScript } from './storage.ts';

/**
 * ScriptableEventHandler de df-script: busca un script activo con el nombre del evento y lo ejecuta.
 * En pre_process puede cambiar la petición o responder directamente; en post_process, la respuesta.
 * Los eventos finales (sin sufijo) corren después de responder; si existe "{evento}.queued", ese
 * script corre en segundo plano.
 */

interface EventScriptRow {
  name: string;
  type: string;
  content: string;
  config: unknown;
  allow_event_modification: boolean;
}

const cache = new Map<string, EventScriptRow | null>();

function parseConfig(v: unknown): unknown {
  if (typeof v !== 'string') return v ?? {};
  try { return JSON.parse(v); } catch { return {}; }
}

async function getEventScript(name: string, ctx: HandlerContext): Promise<EventScriptRow | null> {
  if (cache.has(name)) return cache.get(name)!;
  let script: EventScriptRow | null = null;
  try {
    const row = (await ctx.platform.db('event_script').where('name', name).first()) as Row | undefined;
    if (row && toBool(row.is_active)) {
      script = {
        name: String(row.name), type: String(row.type), content: String(row.content ?? ''),
        config: parseConfig(row.config), allow_event_modification: toBool(row.allow_event_modification),
      };
      const stored = await loadStoredScript(ctx, row.storage_service_id, row.storage_path, row.scm_repository, row.scm_reference)
        .catch((e) => { console.error(`Failed to fetch remote script. ${(e as Error).message}`); throw e; });
      if (stored !== null) script.content = stored;
    }
  } catch (e) {
    console.error(`Error occurred while loading event script. ${(e as Error).message}`);
    return null;
  }
  cache.set(name, script);
  return script;
}

function eventData(ev: ApiEvent, pre: boolean): Row {
  const data: Row = { resource: ev.resource, request: ev.request.toArray() };
  if (!pre) data.response = ev.response ? ev.response.toArray() : [];
  return data;
}

function responseFrom(r: unknown): ServiceResponse {
  if (r && typeof r === 'object' && !Array.isArray(r) && 'content' in (r as Row)) {
    const o = r as Row;
    const resp = new ServiceResponse(o.content, Number(o.status_code ?? 200) || 200);
    if (o.content_type) resp.contentType = String(o.content_type);
    if (o.headers && typeof o.headers === 'object' && !Array.isArray(o.headers)) resp.headers = { ...(o.headers as Record<string, string>) };
    return resp;
  }
  return new ServiceResponse(r);
}

async function handleApiEvent(ev: ApiEvent, script: EventScriptRow, ctx: HandlerContext): Promise<void> {
  const pre = ev.name.endsWith('.pre_process');
  const result = await handleScript(script.name, script.content, script.type, script.config, eventData(ev, pre), ctx);
  if (result === null || result === undefined || !script.allow_event_modification) return;
  const res = (result && typeof result === 'object' ? result : {}) as Row;
  if (pre) {
    const req = res.request;
    if (req && typeof req === 'object' && !Array.isArray(req)) ev.request.mergeFromArray(req as Row);
    if (!isEmpty(res.response)) ev.response = responseFrom(res.response);
    return;
  }
  let response = res.response;
  if (isEmpty(response)) {
    response = typeof result === 'object' && (res.content !== undefined && res.content !== null || res.status_code !== undefined && res.status_code !== null)
      ? result
      : { content: result, status_code: 200 };
  }
  if (ev.response) ev.response.mergeFromArray(response as Row);
  else ev.response = responseFrom(response);
}

async function handleFinalEvent(ev: ApiEvent, ctx: HandlerContext): Promise<void> {
  const script = await getEventScript(ev.name, ctx);
  const queued = script ? null : await getEventScript(`${ev.name}.queued`, ctx);
  const target = script ?? queued;
  if (!target) return;
  const data = eventData(ev, false);
  // No bloquea la respuesta: los errores solo se registran.
  setImmediate(() => {
    handleScript(target.name, target.content, target.type, target.config, data, ctx).catch((e) => {
      console.error(`Event script '${target.name}' failed: ${(e as Error).message}`);
    });
  });
}

/** Suscribe la ejecución de scripts de eventos al bus de la plataforma. */
export function registerEventScripts(platform: Platform): void {
  onEventScriptChange((name) => { cache.delete(name); });
  platform.events.on(/.*/, async (ev) => {
    const ctx = ev.ctx;
    if (!ctx) return;
    if (ev.final) return handleFinalEvent(ev, ctx);
    if (!ev.name.endsWith('.pre_process') && !ev.name.endsWith('.post_process')) return;
    const script = await getEventScript(ev.name, ctx);
    if (script) await handleApiEvent(ev, script, ctx);
  });
}

/** Olvida los scripts en caché (p. ej. al limpiar la caché del sistema). */
export function clearEventScriptCache(): void { cache.clear(); }
