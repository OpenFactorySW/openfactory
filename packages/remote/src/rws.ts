import { createHash } from 'node:crypto';
import {
  BadRequestException, BaseRestService, InternalServerErrorException, PlainException, RestException, ServiceCache, ServiceResponse,
  ServiceTypeGroups, toBool, verbToMask, type ConfigHandler, type HandlerContext, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { catalogEntry } from '@openfactory/system';
import { Agent, FormData, ProxyAgent, fetch, type Dispatcher } from 'undici';
import { parse as parseYaml } from 'yaml';

/**
 * Servicio HTTP remoto (rws) de df-rws (Apache-2.0): reenvía la petición a base_url más la ruta del recurso,
 * con los parámetros y encabezados configurados, y devuelve la respuesta del servicio remoto.
 */

// ------------------------------------------------------------------ configuración

const PARAM_FIELDS = ['name', 'value', 'exclude', 'outbound', 'cache_key', 'action'];
const HEADER_FIELDS = ['name', 'value', 'pass_from_client', 'action'];

function parseJson(v: unknown): unknown {
  if (typeof v !== 'string') return v ?? null;
  try { return JSON.parse(v); } catch { return v; }
}

async function loadRwsConfig(serviceId: number, ctx: HandlerContext): Promise<Row> {
  const row = (await ctx.db('rws_config').where('service_id', serviceId).first()) as Row | undefined;
  const out: Row = {
    service_id: serviceId,
    base_url: row?.base_url ?? null,
    options: parseJson(row?.options ?? null),
    replace_link: toBool(row?.replace_link ?? false),
    implements_access_list: toBool(row?.implements_access_list ?? false),
  };
  out.parameters = ((await ctx.db('rws_parameters_config').where('service_id', serviceId).orderBy('id')) as Row[]).map((p) => ({
    id: Number(p.id), service_id: Number(p.service_id), name: p.name, value: p.value ?? null,
    exclude: toBool(p.exclude), outbound: toBool(p.outbound), cache_key: toBool(p.cache_key), action: Number(p.action ?? 0),
  }));
  out.headers = ((await ctx.db('rws_headers_config').where('service_id', serviceId).orderBy('id')) as Row[]).map((h) => ({
    id: Number(h.id), service_id: Number(h.service_id), name: h.name, value: h.value ?? null,
    pass_from_client: toBool(h.pass_from_client), action: Number(h.action ?? 0),
  }));
  const cache = (await ctx.db('service_cache_config').where('service_id', serviceId).first()) as Row | undefined;
  Object.assign(out, { cache_enabled: toBool(cache?.cache_enabled ?? false), cache_ttl: Number(cache?.cache_ttl ?? 0) });
  return out;
}

function rowFor(fields: string[], src: Row, serviceId: number): Row {
  const r: Row = { service_id: serviceId };
  for (const f of fields) {
    if (!(f in src)) continue;
    let v = src[f];
    if (['exclude', 'outbound', 'cache_key', 'pass_from_client'].includes(f)) v = toBool(v) ? 1 : 0;
    else if (f === 'action') v = Number(v) || 0;
    else if (v !== null && v !== undefined && typeof v !== 'string') v = String(v);
    r[f] = v;
  }
  return r;
}

/** ServiceCacheConfig::setConfig: la fila se crea siempre (con los valores por omisión si no vienen). */
export async function saveServiceCacheConfig(serviceId: number, config: Row, ctx: HandlerContext): Promise<void> {
  const has = (await ctx.db('service_cache_config').where('service_id', serviceId).first()) as Row | undefined;
  const data: Row = {};
  if ('cache_enabled' in config) data.cache_enabled = toBool(config.cache_enabled) ? 1 : 0;
  if ('cache_ttl' in config) data.cache_ttl = Number(config.cache_ttl ?? 0) || 0;
  if (has) { if (Object.keys(data).length) await ctx.db('service_cache_config').where('service_id', serviceId).update(data); }
  else await ctx.db('service_cache_config').insert({ service_id: serviceId, cache_enabled: 0, cache_ttl: 0, ...data });
}

/** json_encode de PHP: barras escapadas y caracteres no ASCII como \\uXXXX. */
export function phpJsonEncode(v: unknown): string {
  return JSON.stringify(v).replace(/\//g, '\\/').replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

export const rwsConfigHandler: ConfigHandler = {
  load: loadRwsConfig,
  async save(serviceId, config, ctx) {
    if ('parameters' in config && config.parameters !== null && config.parameters !== undefined) {
      if (!Array.isArray(config.parameters)) throw new BadRequestException('Web service parameters must be an array.');
      await ctx.db('rws_parameters_config').where('service_id', serviceId).delete();
      for (const p of config.parameters as Row[]) if (p && typeof p === 'object') await ctx.db('rws_parameters_config').insert(rowFor(PARAM_FIELDS, p, serviceId));
    }
    if ('headers' in config && config.headers !== null && config.headers !== undefined) {
      if (!Array.isArray(config.headers)) throw new BadRequestException('Web service headers must be an array.');
      await ctx.db('rws_headers_config').where('service_id', serviceId).delete();
      for (const h of config.headers as Row[]) if (h && typeof h === 'object') await ctx.db('rws_headers_config').insert(rowFor(HEADER_FIELDS, h, serviceId));
    }
    await saveServiceCacheConfig(serviceId, config, ctx);
    const data: Row = {};
    if ('base_url' in config) data.base_url = config.base_url ?? '';
    if ('options' in config) data.options = config.options == null || config.options === '' ? null : typeof config.options === 'string' ? config.options : JSON.stringify(config.options);
    if ('replace_link' in config) data.replace_link = toBool(config.replace_link) ? 1 : 0;
    if ('implements_access_list' in config) data.implements_access_list = toBool(config.implements_access_list) ? 1 : 0;
    const has = await ctx.db('rws_config').where('service_id', serviceId).first();
    if (has) { if (Object.keys(data).length) await ctx.db('rws_config').where('service_id', serviceId).update(data); }
    else await ctx.db('rws_config').insert({ service_id: serviceId, base_url: '', replace_link: 0, implements_access_list: 0, ...data });
  },
  async remove(serviceId, ctx) {
    for (const t of ['rws_config', 'rws_parameters_config', 'rws_headers_config', 'service_cache_config']) await ctx.db(t).where('service_id', serviceId).delete();
  },
  async schema() { return (catalogEntry('rws')?.config_schema ?? []) as unknown[]; },
};

// ------------------------------------------------------------------ utilidades

/** urlencode de PHP: espacios como "+" y todo lo que no sea alfanumérico, "-", "_" o "." codificado. */
export function phpUrlencode(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%20/g, '+');
}

/** empty() de PHP para un valor de parámetro. */
const phpEmpty = (v: unknown) => v === undefined || v === null || v === '' || v === '0' || v === false;

/** Documento OpenAPI propio del servicio (service_doc), en JSON o YAML. */
export async function ownServiceDoc(serviceId: number, ctx: HandlerContext): Promise<Row | null> {
  const row = (await ctx.db('service_doc').where('service_id', serviceId).first().catch(() => null)) as Row | null | undefined;
  if (!row?.content) return null;
  const text = String(row.content);
  try { return JSON.parse(text) as Row; } catch { /* YAML */ }
  try { const d = parseYaml(text) as unknown; return d && typeof d === 'object' ? (d as Row) : null; } catch { return null; }
}

/** Opciones de cURL de DreamFactory que tienen equivalente aquí. Las demás se aceptan y se ignoran. */
interface FetchOpts { proxy?: string; proxyAuth?: string; timeoutMs?: number; connectTimeoutMs?: number; verifyPeer: boolean; userPwd?: string; userAgent?: string; follow: boolean; extraHeaders: string[] }

export function curlOptions(raw: unknown): FetchOpts {
  const o: FetchOpts = { verifyPeer: false, follow: true, extraHeaders: [] };
  if (!raw || typeof raw !== 'object') return o;
  for (const [k0, v] of Object.entries(raw as Row)) {
    const k = k0.toUpperCase();
    if (!/^\d+$/.test(k) && !/^CURL(OPT|INFO)_[A-Z0-9_]+$/.test(k)) throw new InternalServerErrorException(`Invalid configuration: ${k0} is not a defined option.`);
    const s = v === null || v === undefined ? '' : String(v);
    switch (k) {
      case 'CURLOPT_PROXY': o.proxy = s; break;
      case 'CURLOPT_PROXYUSERPWD': o.proxyAuth = s; break;
      case 'CURLOPT_TIMEOUT': o.timeoutMs = Number(s) * 1000; break;
      case 'CURLOPT_TIMEOUT_MS': o.timeoutMs = Number(s); break;
      case 'CURLOPT_CONNECTTIMEOUT': o.connectTimeoutMs = Number(s) * 1000; break;
      case 'CURLOPT_CONNECTTIMEOUT_MS': o.connectTimeoutMs = Number(s); break;
      case 'CURLOPT_SSL_VERIFYPEER': o.verifyPeer = toBool(v); break;
      case 'CURLOPT_USERPWD': o.userPwd = s; break;
      case 'CURLOPT_USERAGENT': o.userAgent = s; break;
      case 'CURLOPT_FOLLOWLOCATION': o.follow = toBool(v); break;
      case 'CURLOPT_HTTPHEADER': if (Array.isArray(v)) o.extraHeaders.push(...v.map(String)); break;
      default: break;
    }
  }
  return o;
}

const dispatchers = new Map<string, Dispatcher>();
function dispatcherFor(o: FetchOpts): Dispatcher {
  const key = JSON.stringify([o.proxy, o.proxyAuth, o.verifyPeer, o.connectTimeoutMs]);
  let d = dispatchers.get(key);
  if (!d) {
    const connect = { rejectUnauthorized: o.verifyPeer, ...(o.connectTimeoutMs ? { timeout: o.connectTimeoutMs } : {}) };
    if (o.proxy) {
      const uri = /^[a-z]+:\/\//i.test(o.proxy) ? o.proxy : `http://${o.proxy}`;
      d = new ProxyAgent({ uri, requestTls: connect, ...(o.proxyAuth ? { token: `Basic ${Buffer.from(o.proxyAuth).toString('base64')}` } : {}) });
    } else {
      d = new Agent({ connect });
    }
    dispatchers.set(key, d);
  }
  return d;
}

/** Errores de red con el número y el texto de cURL, como los publica DreamFactory. */
function curlError(e: unknown, url: URL, timeoutMs?: number, elapsed = 0): RestException {
  const err = e as { cause?: { code?: string; message?: string }; name?: string; message?: string };
  const code = err.cause?.code ?? (err.name === 'TimeoutError' || err.name === 'AbortError' ? 'TIMEOUT' : '');
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  switch (code) {
    case 'ECONNREFUSED': return new RestException(`Failed to connect to ${url.hostname} port ${port} after ${elapsed} ms: Couldn't connect to server`, 500, 7);
    case 'ENOTFOUND': case 'EAI_AGAIN': return new RestException(`Could not resolve host: ${url.hostname}`, 500, 6);
    case 'TIMEOUT': case 'UND_ERR_CONNECT_TIMEOUT': case 'UND_ERR_HEADERS_TIMEOUT':
      return new RestException(`Operation timed out after ${timeoutMs ?? 0} milliseconds`, 500, 28);
    case 'ECONNRESET': return new RestException('Recv failure: Connection reset by peer', 500, 56);
    default: return new RestException(err.cause?.message ?? err.message ?? 'Remote request failed', 500, 500);
  }
}

const HOP = new Set(['transfer-encoding', 'content-length', 'content-encoding', 'connection', 'keep-alive']);

/** Petición HTTP saliente; devuelve el cuerpo (JSON decodificado si corresponde), el estado y los encabezados. */
export async function outbound(method: string, url: string, body: string | FormData | undefined, headers: string[], o: FetchOpts): Promise<{ status: number; result: unknown; contentType: string; headers: Record<string, string> }> {
  const h: Record<string, string> = {};
  for (const line of [...o.extraHeaders, ...headers]) {
    const i = line.indexOf(':');
    if (i > 0) h[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  if (o.userPwd && !Object.keys(h).some((k) => k.toLowerCase() === 'authorization')) h.Authorization = `Basic ${Buffer.from(o.userPwd).toString('base64')}`;
  if (o.userAgent) h['User-Agent'] = o.userAgent;
  // cURL manda un texto en el cuerpo como formulario si nadie dijo otra cosa.
  if (typeof body === 'string' && !Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['Content-Type'] = 'application/x-www-form-urlencoded';
  const u = new URL(url);
  let res;
  const started = Date.now();
  try {
    res = await fetch(u, {
      method, headers: h, body: ['GET', 'HEAD'].includes(method) ? undefined : body,
      redirect: o.follow ? 'follow' : 'manual', dispatcher: dispatcherFor(o),
      signal: o.timeoutMs ? AbortSignal.timeout(o.timeoutMs) : undefined,
    });
  } catch (e) {
    throw curlError(e, u, o.timeoutMs, Date.now() - started < 100 ? 0 : Date.now() - started);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const contentType = res.headers.get('content-type') ?? '';
  let result: unknown = method === 'HEAD' ? null : buf.length ? buf.toString('utf8') : null;
  if (typeof result === 'string' && /application\/json/i.test(contentType)) {
    try { result = JSON.parse(result); } catch { /* texto */ }
  }
  // Binarios (imágenes, PDF...) se devuelven tal cual.
  if (buf.length && !/^text\/|json|xml|javascript|x-www-form-urlencoded/i.test(contentType) && contentType) result = buf;
  const out: Record<string, string> = {};
  res.headers.forEach((v, k) => { if (!HOP.has(k.toLowerCase())) out[k] = v; });
  return { status: res.status, result, contentType, headers: out };
}

// ------------------------------------------------------------------ servicio

export class RemoteWebService extends BaseRestService {
  private cfg: Row = {};
  private doc: Row | null = null;

  async handle(...args: Parameters<BaseRestService['handle']>): Promise<ServiceResponse> {
    const ctx = args[2];
    this.cfg = { ...((this.info.config ?? {}) as Row) };
    this.doc = await ownServiceDoc(this.info.id, ctx);
    return super.handle(...args);
  }

  private baseUrl(): string {
    let base = this.cfg.base_url ? String(this.cfg.base_url) : '';
    if (!base && this.doc) {
      const host = this.doc.host as string | undefined;
      if (host) {
        const schemes = this.doc.schemes;
        const proto = Array.isArray(schemes) ? String(schemes[0] ?? 'http') : schemes ? String(schemes) : 'http';
        base = `${proto}://${host}${String(this.doc.basePath ?? '')}`;
      } else if (Array.isArray(this.doc.servers) && (this.doc.servers[0] as Row)?.url) {
        base = String((this.doc.servers[0] as Row).url);
      }
    }
    if (!base) throw new PlainException('Remote Web Service base url can not be empty.');
    return this.ctx.session.replaceLookups(base, true);
  }

  /** Lista para el editor de roles: los componentes del servicio más las rutas del documento OpenAPI. */
  async accessList(ctx: HandlerContext): Promise<string[]> {
    const list = await super.accessList(ctx);
    const doc = this.doc ?? await ownServiceDoc(this.info.id, ctx);
    for (const raw of Object.keys((doc?.paths ?? {}) as Row)) {
      const path = raw.replace(/^\/+/, '');
      if (!path) continue;
      list.push(path);
      const parts = path.split('/');
      for (let i = parts.length - 2; i >= 0; i--) if (parts[i]) list.push(`${parts[i]}/*`);
    }
    return [...new Set(list)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  /** Evento por ruta del documento OpenAPI (RemoteWeb::matchEventPath). */
  protected eventTargets(): { name: string; resource: string }[] {
    const match = this.resourcePath ? this.matchEventPath(this.resourcePath) : null;
    if (match) return [{ name: `${this.info.name}.${match}`, resource: this.resourcePath }];
    return super.eventTargets();
  }

  private matchEventPath(search: string): string | null {
    const pieces = search.split('/');
    for (const p of Object.keys((this.doc?.paths ?? {}) as Row)) {
      const trimmed = p.replace(/^\/+|\/+$/g, '');
      const i = trimmed.indexOf('/');
      const path = i >= 0 ? trimmed.slice(i + 1).replace(/^\/+|\/+$/g, '') : '';
      const pathPieces = path.split('/');
      if (pathPieces.length !== pieces.length) continue;
      const diffs = pathPieces.map((x, n) => (x === pieces[n] ? null : x)).filter((x) => x !== null) as string[];
      if (diffs.some((d) => !d.startsWith('{'))) continue;
      return path.replace(/\//g, '.');
    }
    return null;
  }

  private applies(item: Row): boolean { return (Number(item.action) & verbToMask(this.action)) !== 0; }

  /** buildParameterString: parámetros del cliente (menos los excluidos) y los configurados. */
  private buildQuery(): { query: string; cacheQuery: string } {
    const parts: string[] = [];
    const keyParts: string[] = [];
    const configured = Array.isArray(this.cfg.parameters) ? (this.cfg.parameters as Row[]) : [];
    const add = (name: string, value: unknown, toQuery: boolean, toKey: boolean) => {
      if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value as Row)) add(`${name}[${k}]`, v, toQuery, toKey);
        return;
      }
      let val = value === null || value === undefined ? '' : String(value);
      val = this.ctx.session.replaceLookups(val, true);
      let part = phpUrlencode(name);
      if (!phpEmpty(val)) part += `=${phpUrlencode(val)}`;
      if (!part) return;
      if (toQuery) parts.push(part);
      if (toKey) keyParts.push(part);
    };
    for (const [name, value] of this.queryPairs()) {
      let toQuery = true; let toKey = true;
      for (const p of configured) {
        if (toBool(p.exclude) && name.toLowerCase() === String(p.name ?? '').toLowerCase() && this.applies(p)) {
          toQuery = !toBool(p.outbound ?? true);
          toKey = !toBool(p.cache_key ?? true);
        }
      }
      add(name, value, toQuery, toKey);
    }
    for (const p of configured) {
      if (toBool(p.exclude) || !this.applies(p)) continue;
      add(String(p.name ?? ''), p.value, toBool(p.outbound ?? true), toBool(p.cache_key ?? true));
    }
    return { query: parts.join('&'), cacheQuery: keyParts.join('&') };
  }

  /** Parámetros de la URL en el orden en que llegaron. */
  private queryPairs(): [string, string][] {
    const q = this.request.uri.includes('?') ? this.request.uri.slice(this.request.uri.indexOf('?') + 1) : '';
    const out: [string, string][] = [];
    for (const [k, v] of new URLSearchParams(q)) out.push([k, v]);
    for (const [k, v] of Object.entries(this.request.params)) if (!out.some(([a]) => a === k)) out.push([k, v]);
    return out;
  }

  /** Encabezados configurados; pass_from_client toma el valor de la petición del cliente. */
  private buildHeaders(): string[] {
    const out: string[] = [];
    for (const h of Array.isArray(this.cfg.headers) ? (this.cfg.headers as Row[]) : []) {
      if (!h || typeof h !== 'object' || !this.applies(h)) continue;
      const name = String(h.name ?? '');
      let value = h.value === null || h.value === undefined ? '' : String(h.value);
      if (toBool(h.pass_from_client)) value = this.request.header(name) ?? this.request.header(name.replace(/_/g, '-')) ?? '';
      value = this.ctx.session.replaceLookups(value, true);
      // cURL no manda un encabezado sin valor.
      if (value.trim() === '') continue;
      out.push(`${name}: ${value}`);
    }
    return out;
  }

  private body(): string | FormData | undefined {
    const raw = this.request.content?.length ? this.request.content.toString('utf8') : '';
    if (raw && !this.request.files) return raw;
    // Sin cuerpo: los campos del formulario y los parámetros (input() de Laravel) van como multipart.
    const fields: Row = { ...this.request.params };
    if (this.request.payload && typeof this.request.payload === 'object' && !Array.isArray(this.request.payload)) Object.assign(fields, this.request.payload as Row);
    const form = new FormData();
    let n = 0;
    for (const [k, v] of Object.entries(fields)) { form.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v ?? '')); n++; }
    for (const [field, files] of Object.entries(this.request.files ?? {})) {
      for (const f of files) { form.append(field, new Blob([f.data], { type: f.type || 'application/octet-stream' }), f.name); n++; }
    }
    if (n) return form;
    // cURL con un arreglo vacío en POSTFIELDS: cuerpo vacío como formulario.
    return ['GET', 'HEAD'].includes(this.action) ? undefined : '';
  }

  /** Reemplaza las URL de los servicios rws activos por las de esta API (replace_link). */
  private async fixLinks(result: unknown): Promise<unknown> {
    if (!toBool(this.cfg.replace_link) || Buffer.isBuffer(result)) return result;
    const isObj = result !== null && typeof result === 'object';
    let s = isObj ? JSON.stringify(result) : typeof result === 'string' ? result : '';
    if (!s) return result;
    const rows = (await this.ctx.db('service').join('rws_config', 'rws_config.service_id', 'service.id')
      .where('service.type', 'rws').where('service.is_active', 1).select('service.name', 'rws_config.base_url')) as Row[];
    for (const r of rows) {
      const base = String(r.base_url ?? '').replace(/^\/+|\/+$/g, '');
      if (!base) continue;
      const mine = `${this.ctx.baseUrl.replace(/\/+$/, '')}/api/v2/${String(r.name)}`;
      const from = isObj ? JSON.stringify(base).slice(1, -1) : base;
      const to = isObj ? JSON.stringify(mine).slice(1, -1) : mine;
      s = s.split(from).join(to);
    }
    return isObj ? JSON.parse(s) : s;
  }

  protected async processRequest(): Promise<unknown> {
    if (!toBool(this.cfg.implements_access_list) && this.action === 'GET' && this.request.paramBool('as_access_list')) {
      return { resource: await this.accessList(this.ctx) };
    }
    const opts = curlOptions(this.cfg.options);
    const headers = this.buildHeaders();
    const { query, cacheQuery } = this.buildQuery();
    const base = this.baseUrl();
    const segments = this.resourceParts.map((p) => encodeURIComponent(p));
    let url = segments.length ? `${base.replace(/\/+$/, '')}/${segments.join('/')}` : base;
    if (query) url += (base.includes('?') ? '&' : '?') + query;

    const cache = new ServiceCache(this.ctx.platform, this.info.name);
    let cacheKey = '';
    if (toBool(this.cfg.cache_enabled) && this.action === 'GET') {
      let k = `${this.action}:${this.info.name}`;
      if (segments.length) k += `:${segments.join('.')}`;
      if (cacheQuery) k += `:${cacheQuery}`;
      cacheKey = createHash('sha256').update(k).digest('hex');
      const hit = await cache.get<unknown>(cacheKey);
      if (hit !== undefined && hit !== null) return new ServiceResponse(hit);
    }

    const r = await outbound(this.action, url, this.body(), headers, opts);
    if (r.status >= 300) {
      const msg = typeof r.result === 'string' ? r.result : Buffer.isBuffer(r.result) ? r.result.toString('utf8') : r.result == null ? '' : phpJsonEncode(r.result);
      throw new RestException(msg ?? '', r.status, r.status);
    }
    const result = await this.fixLinks(r.result);
    const isJson = result !== null && typeof result === 'object' && !Buffer.isBuffer(result);
    const response = new ServiceResponse(result, r.status, isJson ? 'application/json' : (r.contentType || 'text/plain'), r.headers);
    if (isJson) for (const k of Object.keys(response.headers)) if (k.toLowerCase() === 'content-type') delete response.headers[k];
    response.negotiate = !isJson;
    if (cacheKey && !Buffer.isBuffer(result)) await cache.put(cacheKey, result, Number(this.cfg.cache_ttl ?? 0) || 0);
    return response;
  }
}

export function rwsServiceType(): ServiceTypeDef {
  const e = catalogEntry('rws');
  return {
    name: 'rws', label: e?.label ?? 'HTTP Service', description: e?.description ?? 'A service to handle Remote Web Services',
    group: e?.group ?? ServiceTypeGroups.REMOTE, singleton: false,
    dependenciesRequired: e?.dependencies_required ?? null, subscriptionRequired: e?.subscription_required ?? null,
    serviceDefinitionEditable: e?.service_definition_editable ?? false,
    config: rwsConfigHandler,
    factory: (info: ServiceInfo) => new RemoteWebService(info),
  };
}
