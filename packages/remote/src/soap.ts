import {
  BadRequestException, BaseRestService, InternalServerErrorException, NotFoundException, RestException, ServiceCache,
  ServiceResponse, ServiceTypeGroups, toBool, type ConfigHandler, type HandlerContext, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { catalogEntry } from '@openfactory/system';
import { saveServiceCacheConfig } from './rws.ts';

/**
 * Servicio SOAP (tipo "soap"), escrito desde cero: lee el WSDL, publica cada operación como recurso
 * (GET o POST /{servicio}/{operación}) y devuelve la respuesta convertida a JSON.
 *
 * La configuración se guarda en service.config (no hay tabla soap_config en el esquema de 54 tablas):
 *   wsdl      URL o ruta del WSDL (obligatorio)
 *   endpoint  URL a la que se mandan las llamadas, si no es la del WSDL
 *   options   opciones del cliente: login/password (Basic), wsse_username/wsse_password (WS-Security),
 *             timeout (segundos), headers (encabezados HTTP)
 *   headers   encabezados SOAP: [{name, namespace, data}] (data es un objeto o un XML)
 *   cache_enabled, cache_ttl (minutos)
 */

type SoapClient = Row & {
  describe(): Row;
  addSoapHeader(h: unknown, name?: string, ns?: string, xmlns?: string): void;
  setSecurity(s: unknown): void;
  setEndpoint(url: string): void;
  addHttpHeader(name: string, value: string): void;
};
interface SoapModule {
  createClientAsync(url: string, opts?: Row): Promise<SoapClient>;
  BasicAuthSecurity: new (u: string, p: string) => unknown;
  WSSecurity: new (u: string, p: string, o?: Row) => unknown;
}

let soapMod: SoapModule | null = null;
async function soap(): Promise<SoapModule> {
  soapMod ??= (await import('soap')) as unknown as SoapModule;
  return soapMod;
}

const CONFIG_FIELDS = ['wsdl', 'endpoint', 'options', 'headers'];

export const soapConfigHandler: ConfigHandler = {
  async load(serviceId, ctx) {
    const row = (await ctx.db('service').where('id', serviceId).first()) as Row | undefined;
    let cfg: Row = {};
    if (typeof row?.config === 'string' && row.config) { try { cfg = JSON.parse(row.config) as Row; } catch { cfg = {}; } }
    const out: Row = { service_id: serviceId };
    for (const f of CONFIG_FIELDS) out[f] = cfg[f] ?? null;
    const cache = (await ctx.db('service_cache_config').where('service_id', serviceId).first()) as Row | undefined;
    out.cache_enabled = cache ? toBool(cache.cache_enabled) : false;
    out.cache_ttl = cache ? Number(cache.cache_ttl ?? 0) : 0;
    return out;
  },
  async save(serviceId, config, ctx) {
    const row = (await ctx.db('service').where('id', serviceId).first()) as Row | undefined;
    let cur: Row = {};
    if (typeof row?.config === 'string' && row.config) { try { cur = JSON.parse(row.config) as Row; } catch { cur = {}; } }
    for (const f of CONFIG_FIELDS) if (f in config) cur[f] = config[f] === '' ? null : config[f];
    if (!cur.wsdl) throw new BadRequestException('A WSDL location is required for a SOAP service.');
    if (cur.headers != null && !Array.isArray(cur.headers)) throw new BadRequestException('SOAP headers must be an array.');
    await ctx.db('service').where('id', serviceId).update({ config: JSON.stringify(cur) });
    await saveServiceCacheConfig(serviceId, config, ctx);
  },
  async remove(serviceId, ctx) { await ctx.db('service_cache_config').where('service_id', serviceId).delete(); },
  async schema() { return (catalogEntry('soap')?.config_schema ?? []) as unknown[]; },
};

/** Clientes SOAP por servicio (leer el WSDL es caro); se descartan al editar el servicio. */
const clients = new Map<string, { sig: string; client: SoapClient }>();
export function purgeSoapClient(name?: string): void {
  if (!name) clients.clear(); else clients.delete(name);
}

async function clientFor(info: ServiceInfo, cfg: Row, ctx: HandlerContext): Promise<SoapClient> {
  const sig = JSON.stringify([cfg.wsdl, cfg.endpoint, cfg.options, cfg.headers]);
  const key = info.name.toLowerCase();
  const hit = clients.get(key);
  if (hit && hit.sig === sig) return hit.client;
  const s = await soap();
  const options = (cfg.options && typeof cfg.options === 'object' ? cfg.options : {}) as Row;
  const lookup = (v: unknown) => (typeof v === 'string' ? ctx.session.replaceLookups(v, true) : v);
  const wsdl = String(lookup(cfg.wsdl) ?? '');
  if (!wsdl) throw new InternalServerErrorException('A WSDL location is required for a SOAP service.');
  const wsdlHeaders: Row = {};
  if (options.login) wsdlHeaders.Authorization = `Basic ${Buffer.from(`${String(lookup(options.login))}:${String(lookup(options.password ?? ''))}`).toString('base64')}`;
  let client: SoapClient;
  try {
    client = await s.createClientAsync(wsdl, {
      wsdl_headers: wsdlHeaders, disableCache: true,
      ...(options.timeout ? { wsdl_options: { timeout: Number(options.timeout) * 1000 } } : {}),
    });
  } catch (e) {
    throw new InternalServerErrorException(`Unexpected SOAP exception: SOAP-ERROR: Parsing WSDL: Couldn't load from '${wsdl}': ${(e as Error).message}`);
  }
  if (cfg.endpoint) client.setEndpoint(String(lookup(cfg.endpoint)));
  if (options.login) client.setSecurity(new s.BasicAuthSecurity(String(lookup(options.login)), String(lookup(options.password ?? ''))));
  if (options.wsse_username) client.setSecurity(new s.WSSecurity(String(lookup(options.wsse_username)), String(lookup(options.wsse_password ?? '')), { passwordType: 'PasswordText', hasTimeStamp: false }));
  if (options.headers && typeof options.headers === 'object') {
    for (const [k, v] of Object.entries(options.headers as Row)) client.addHttpHeader(k, String(lookup(v)));
  }
  for (const h of Array.isArray(cfg.headers) ? (cfg.headers as Row[]) : []) {
    if (!h || typeof h !== 'object') continue;
    const data = typeof h.data === 'string' && h.data.trim().startsWith('<') ? lookup(h.data) : h.data;
    if (typeof data === 'string') client.addSoapHeader(data);
    else client.addSoapHeader({ [String(h.name ?? 'Header')]: data ?? {} }, String(h.name ?? 'Header'), 'h', h.namespace ? String(h.namespace) : undefined);
  }
  clients.set(key, { sig, client });
  return client;
}

/** Operaciones del WSDL: nombre → descripción de la entrada y la salida. */
function operations(client: SoapClient): Map<string, { input: unknown; output: unknown }> {
  const out = new Map<string, { input: unknown; output: unknown }>();
  for (const svc of Object.values(client.describe())) {
    for (const port of Object.values(svc as Row)) {
      for (const [name, op] of Object.entries(port as Row)) {
        if (!out.has(name)) out.set(name, { input: (op as Row)?.input ?? null, output: (op as Row)?.output ?? null });
      }
    }
  }
  return out;
}

/** Los valores del resultado de node-soap (atributos, $value) a JSON simple. */
function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  if (v instanceof Date) return v.toISOString();
  if (v && typeof v === 'object') {
    const o = v as Row;
    if ('$value' in o && Object.keys(o).every((k) => k === '$value' || k === 'attributes')) return plain(o.$value);
    const r: Row = {};
    for (const [k, x] of Object.entries(o)) if (k !== 'attributes') r[k] = plain(x);
    return r;
  }
  return v;
}

export class SoapService extends BaseRestService {
  private cfg: Row = {};

  async handle(...args: Parameters<BaseRestService['handle']>): Promise<ServiceResponse> {
    this.cfg = { ...((this.info.config ?? {}) as Row) };
    return super.handle(...args);
  }

  async accessList(ctx: HandlerContext): Promise<string[]> {
    const list = await super.accessList(ctx);
    try {
      const client = await clientFor(this.info, (this.info.config ?? {}) as Row, ctx);
      for (const name of operations(client).keys()) list.push(name);
    } catch { /* WSDL no disponible */ }
    return [...new Set(list)];
  }

  protected eventTargets(): { name: string; resource: string }[] {
    if (this.resource) return [{ name: `${this.info.name}.${this.resource}`, resource: this.resourcePath }];
    return super.eventTargets();
  }

  protected async processRequest(): Promise<unknown> {
    if (this.action === 'GET' && this.request.paramBool('as_access_list')) return { resource: await this.accessList(this.ctx) };
    const client = await clientFor(this.info, this.cfg, this.ctx);
    const ops = operations(client);
    if (!this.resource) {
      if (this.action !== 'GET') return false;
      const names = [...ops.keys()].sort();
      if (this.request.paramBool('as_list')) return { resource: names };
      return { resource: names.map((name) => ({ name, input: ops.get(name)!.input, output: ops.get(name)!.output })) };
    }
    if (!['GET', 'POST'].includes(this.action)) return false;
    const name = [...ops.keys()].find((n) => n.toLowerCase() === this.resource.toLowerCase());
    if (!name) throw new NotFoundException(`Function '${this.resource}' does not exist on this service.`);
    // Argumentos: el cuerpo (objeto) o, si no hay, los parámetros de la URL.
    const payload = this.request.payload;
    let args: Row = {};
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) args = { ...(payload as Row) };
    else for (const [k, v] of Object.entries(this.request.params)) if (!['api_key', 'session_token', '_'].includes(k)) args[k] = v;

    const cache = new ServiceCache(this.ctx.platform, this.info.name);
    let cacheKey = '';
    if (toBool(this.cfg.cache_enabled) && this.action === 'GET') {
      cacheKey = `${name}:${JSON.stringify(Object.keys(args).sort().map((k) => [k, args[k]]))}`;
      const hit = await cache.get<unknown>(cacheKey);
      if (hit !== undefined && hit !== null) return hit;
    }
    const fn = client[`${name}Async`] as ((a: Row) => Promise<unknown[]>) | undefined;
    if (typeof fn !== 'function') throw new NotFoundException(`Function '${this.resource}' does not exist on this service.`);
    let result: unknown;
    try {
      const r = await fn.call(client, args);
      result = plain(r[0] ?? null);
    } catch (e) {
      const err = e as { root?: { Envelope?: { Body?: { Fault?: Row } } }; message?: string; response?: { status?: number } };
      const fault = err.root?.Envelope?.Body?.Fault;
      if (fault) {
        const code = String(fault.faultcode ?? (fault.Code as Row)?.Value ?? 'Server');
        const msg = String(fault.faultstring ?? ((fault.Reason as Row)?.Text as Row)?.$value ?? (fault.Reason as Row)?.Text ?? err.message ?? 'SOAP Fault');
        throw new RestException(msg, /client/i.test(code.replace(/^.*:/, "")) ? 400 : 500, code.replace(/^.*:/, ''), { faultcode: code, detail: plain(fault.detail ?? fault.Detail ?? null) });
      }
      throw new InternalServerErrorException(`Unexpected SOAP exception: ${err.message ?? String(e)}`);
    }
    if (cacheKey) await cache.put(cacheKey, result, Number(this.cfg.cache_ttl ?? 0) || 0);
    return result ?? { success: true };
  }
}

export function soapServiceType(): ServiceTypeDef {
  const e = catalogEntry('soap');
  return {
    name: 'soap', label: e?.label ?? 'SOAP Service', description: e?.description ?? 'A service to handle SOAP Services',
    group: e?.group ?? ServiceTypeGroups.REMOTE, singleton: false,
    dependenciesRequired: null, subscriptionRequired: null, serviceDefinitionEditable: false,
    config: soapConfigHandler,
    factory: (info: ServiceInfo) => new SoapService(info),
  };
}
