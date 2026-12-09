import type { Knex } from 'knex';
import { BadRequestException, RestException, toRestException } from './errors.ts';
import { ServiceRequest, ServiceResponse, isResponse } from './request.ts';
import type { SessionContext } from './session.ts';
import { eventName } from './events.ts';
import type { Platform } from './platform.ts';
import { ApiOptions, verbToMask } from './enums.ts';

/** Fila de la tabla "service". */
export interface ServiceInfo {
  id: number;
  name: string;
  label: string;
  description: string | null;
  is_active: boolean;
  type: string;
  mutable: boolean;
  deletable: boolean;
  config: Record<string, unknown>;
}

/** Contexto de ejecución que recibe cada servicio y recurso. */
export interface HandlerContext {
  platform: Platform;
  session: SessionContext;
  db: Knex;
  /** URL base pública, p. ej. http://localhost:8080 */
  baseUrl: string;
  /** URL completa de la petición actual (para el claim iss del JWT). */
  requestUrl: string;
}

export interface AccessException { verb_mask: number; resource: string }

/** Manejo de la configuración de un tipo de servicio (tablas *_config). */
export interface ConfigHandler {
  load(serviceId: number, ctx: HandlerContext): Promise<Record<string, unknown>>;
  save(serviceId: number, config: Record<string, unknown>, ctx: HandlerContext): Promise<void>;
  remove?(serviceId: number, ctx: HandlerContext): Promise<void>;
  schema?(ctx: HandlerContext): Promise<unknown[]>;
}

/** Tipo de servicio registrable en el catálogo (equivale a ServiceType de df-core). */
export interface ServiceTypeDef {
  name: string;
  label: string;
  description: string;
  group: string;
  singleton?: boolean;
  dependenciesRequired?: unknown;
  subscriptionRequired?: unknown;
  serviceDefinitionEditable?: boolean;
  accessExceptions?: AccessException[];
  config?: ConfigHandler;
  factory(info: ServiceInfo): RestService;
}

export function isAccessException(type: ServiceTypeDef | undefined, action: string, path: string | null): boolean {
  const verb = verbToMask(action);
  for (const e of type?.accessExceptions ?? []) {
    if ((verb & e.verb_mask) && (e.resource === '*' || e.resource === (path ?? ''))) return true;
  }
  return false;
}

/** Un servicio de la API. */
export interface RestService {
  readonly info: ServiceInfo;
  handle(req: ServiceRequest, resourcePath: string, ctx: HandlerContext): Promise<ServiceResponse>;
  /** Lista de componentes para el editor de roles (?as_access_list). */
  accessList?(ctx: HandlerContext): Promise<string[]>;
}

/**
 * Base de RestHandler: pipeline pre_process → proceso → post_process → evento final,
 * con despacho por verbo (handleGET, handlePOST...) y alias de verbos.
 */
export abstract class RestHandler {
  protected request!: ServiceRequest;
  protected ctx!: HandlerContext;
  protected action = 'GET';
  /** Ruta completa debajo del servicio, p. ej. "role/5". */
  protected resourcePath = '';
  /** Primer segmento después de este manejador. */
  protected resource = '';
  /** Segmentos restantes. */
  protected resourceParts: string[] = [];
  protected verbAliases: Record<string, string> = {};

  abstract readonly serviceName: string;
  /** Nombre para los eventos (servicio o servicio.recurso). */
  protected abstract eventBase(): string;
  protected eventResource(): string { return this.resourcePath; }

  /**
   * Eventos que dispara este manejador. Normalmente uno; los recursos de tablas disparan además
   * el evento genérico ({table_name}) y el específico (nombre real), igual que DreamFactory.
   */
  protected eventTargets(): { name: string; resource: string }[] {
    return [{ name: this.eventBase(), resource: this.eventResource() }];
  }

  protected async fire(suffix: 'pre_process' | 'post_process' | null, response?: ServiceResponse): Promise<ServiceResponse | undefined> {
    let resp = response;
    for (const t of this.eventTargets()) {
      const name = eventName(t.name, '', this.request.method, suffix ?? undefined);
      const ev = { name, resource: t.resource, request: this.request, response: resp, session: this.ctx.session, ctx: this.ctx, final: suffix === null };
      await this.ctx.platform.events.emit(ev);
      resp = ev.response;
    }
    return resp;
  }

  protected getPayload<T = Record<string, unknown>>(key?: string, def?: unknown): T {
    const p = this.request.payload as Record<string, unknown> | undefined;
    if (!key) return (p ?? {}) as T;
    return (p && typeof p === 'object' && key in p ? p[key] : def) as T;
  }

  protected async runPipeline(): Promise<ServiceResponse> {
    let response: ServiceResponse;
    try {
      const pre = await this.fire('pre_process');
      if (pre) response = pre;
      else {
        const result = await this.processRequest();
        if (result === false) {
          throw new BadRequestException(`${capitalize(this.action)} requests without a resource are not currently supported by the '${this.serviceName}' service.`);
        }
        response = isResponse(result) ? result : new ServiceResponse(result);
      }
    } catch (e) {
      response = exceptionToResponse(e);
    }
    try {
      response = (await this.fire('post_process', response)) ?? response;
    } catch (e) {
      response = exceptionToResponse(e);
    }
    await this.fire(null, response).catch(() => undefined);
    return response;
  }

  protected async processRequest(): Promise<unknown> {
    let verb = this.action;
    const alias = this.verbAliases[verb];
    if (alias) verb = alias;
    const fn = (this as unknown as Record<string, unknown>)[`handle${verb}`];
    if (typeof fn !== 'function') return false;
    return (fn as () => Promise<unknown>).call(this);
  }
}

export function capitalize(s: string): string { return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase(); }

export function exceptionToResponse(e: unknown): ServiceResponse {
  const r = toRestException(e);
  if (!(e instanceof RestException)) console.error(e);
  return new ServiceResponse(r.toJSON(), r.statusCode);
}

/** Constructor de un recurso hijo de un servicio. */
export type ResourceFactory = new (service: BaseRestService) => BaseRestResource;

export interface ResourceEntry {
  name: string;
  label: string;
  description?: string;
  className?: string;
  singleton?: boolean;
  readOnly?: boolean;
  subscriptionRequired?: unknown;
  factory: ResourceFactory;
}

/** Servicio con recursos hijos (system, user, db...). */
export abstract class BaseRestService extends RestHandler implements RestService {
  constructor(readonly info: ServiceInfo) { super(); }
  get serviceName(): string { return this.info.name; }
  protected eventBase(): string { return this.info.name; }

  /** Recursos que maneja el servicio; los nombres pueden tener "/" (p. ej. "admin/session"). */
  resources(): ResourceEntry[] { return []; }

  async handle(req: ServiceRequest, resourcePath: string, ctx: HandlerContext): Promise<ServiceResponse> {
    this.request = req;
    this.ctx = ctx;
    this.action = req.method === 'HEAD' ? 'GET' : req.method;
    this.resourcePath = resourcePath.replace(/^\/+|\/+$/g, '');
    this.resourceParts = this.resourcePath ? this.resourcePath.split('/') : [];
    this.resource = this.resourceParts[0] ?? '';
    const entries = this.resources();
    if (this.resourcePath && entries.length) {
      // La coincidencia más larga gana: "admin/session" antes que "admin".
      const sorted = [...entries].sort((a, b) => b.name.length - a.name.length);
      const lower = this.resourcePath.toLowerCase();
      const entry = sorted.find((e) => lower === e.name || lower.startsWith(e.name + '/'));
      if (!entry) {
        return exceptionToResponse(new RestException(`Resource '${this.resource}' not found for service '${this.info.name}'.`, 404));
      }
      const res = new entry.factory(this);
      return res.handleResource(req, entry, this.resourcePath.slice(entry.name.length).replace(/^\/+/, ''), ctx);
    }
    return this.runPipeline();
  }

  protected async handleGET(): Promise<unknown> {
    if (this.request.paramBool('as_access_list')) return { resource: await this.accessList(this.ctx) };
    const list = this.resources().map((e) => ({
      name: e.name, label: e.label, description: e.description ?? '', class_name: e.className ?? null,
      singleton: e.singleton ?? false, read_only: e.readOnly ?? false, subscription_required: e.subscriptionRequired ?? null,
    }));
    if (this.request.paramBool(ApiOptions.AS_LIST)) return { resource: list.map((r) => r.name) };
    const fields = this.request.param(ApiOptions.FIELDS);
    if (fields && fields !== '*') {
      const keep = fields.split(',').map((f) => f.trim());
      return { resource: list.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => keep.includes(k)))) };
    }
    return { resource: list };
  }

  async accessList(ctx: HandlerContext): Promise<string[]> {
    const list: string[] = [];
    if (ctx.session.getServicePermissions(this.info.name)) list.push('', '*');
    for (const e of this.resources()) {
      if (ctx.session.getServicePermissions(this.info.name, e.name)) {
        if (!e.name.includes('/')) list.push(`${e.name}/`, `${e.name}/*`);
        else list.push(e.name);
      }
    }
    return list;
  }
}

/** Recurso hijo de un servicio (equivale a BaseRestResource). */
export abstract class BaseRestResource extends RestHandler {
  protected entry!: ResourceEntry;
  /** Lo que queda de la ruta después del nombre del recurso (p. ej. el id). */
  protected id = '';
  constructor(protected service: BaseRestService) { super(); }
  get serviceName(): string { return this.service.info.name; }
  /** Igual que DreamFactory: servicio.recurso (sin el id); el id va en event.resource. */
  protected eventBase(): string {
    return `${this.service.info.name}.${this.entry.name.replace(/\//g, '.')}`;
  }
  protected eventResource(): string { return this.id; }

  async handleResource(req: ServiceRequest, entry: ResourceEntry, rest: string, ctx: HandlerContext): Promise<ServiceResponse> {
    this.request = req;
    this.ctx = ctx;
    this.entry = entry;
    this.action = req.method === 'HEAD' ? 'GET' : req.method;
    this.id = rest;
    this.resourcePath = rest ? `${entry.name}/${rest}` : entry.name;
    this.resourceParts = rest ? rest.split('/') : [];
    this.resource = this.resourceParts[0] ?? '';
    return this.runPipeline();
  }

  protected async processRequest(): Promise<unknown> {
    const r = await super.processRequest();
    if (r === false) {
      throw new BadRequestException(`${capitalize(this.action)} requests for resource '${this.resourcePath}' are not currently supported by the '${this.serviceName}' service.`);
    }
    return r;
  }
}
