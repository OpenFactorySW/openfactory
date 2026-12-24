import { logger } from './logger.ts';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { Platform } from './platform.ts';
import { authenticate } from './auth.ts';
import { ServiceRequest, ServiceResponse } from './request.ts';
import { BadRequestException, ForbiddenException, MethodNotAllowedException, RestException, UnauthorizedException, toRestException } from './errors.ts';
import { isAccessException, type HandlerContext } from './service.ts';
import { ApiOptions, RequestorTypes, verbToMask } from './enums.ts';
import type { SessionContext } from './session.ts';
import { toBool } from './model.ts';
import Busboy from 'busboy';
import { Readable } from 'node:stream';
import { csvToArray, formatResponse, printR, xmlPayload, xmlToArray } from './formats.ts';
import type { UploadedFile } from './request.ts';

interface RawRequest { rawBody?: Buffer; formBody?: Buffer; uploadedFiles?: Record<string, UploadedFile[]> }

/** Cuerpo según su tipo, como ServiceRequest::getPayloadData de df-core. */
function parseBody(buf: Buffer, contentType: string): unknown {
  const ct = contentType.toLowerCase();
  const text = () => buf.toString('utf8');
  if (!buf.length) return undefined;
  if (ct.includes('xml')) return xmlPayload(text()) ?? undefined;
  if (ct.includes('csv')) {
    const rows = csvToArray(text());
    return rows.length ? { resource: rows } : undefined;
  }
  if (ct.startsWith('text/plain')) {
    const s = text();
    try { return s.trim() ? JSON.parse(s) : undefined; } catch { return s; }
  }
  // Otros tipos: JSON si se puede leer como JSON, si no el texto (o nada si es binario).
  const s = text();
  try { return s.trim() ? JSON.parse(s) : undefined; } catch { /* no es JSON */ }
  if (!ct || ct.startsWith('text/') || ct.includes('json') || ct.includes('javascript')) {
    const x = xmlPayload(s);
    if (x) return x;
    return s;
  }
  return undefined;
}

function parseMultipart(req: FastifyRequest, buf: Buffer): Promise<{ fields: Record<string, unknown>; files: Record<string, UploadedFile[]> }> {
  return new Promise((resolve, reject) => {
    const fields: Record<string, unknown> = {};
    const files: Record<string, UploadedFile[]> = {};
    let bb: Busboy.Busboy;
    try {
      bb = Busboy({ headers: req.headers as Record<string, string>, limits: { fileSize: 1024 * 1024 * 1024 } });
    } catch (e) { reject(new BadRequestException(`Invalid multipart request: ${(e as Error).message}`)); return; }
    bb.on('field', (name, value) => {
      const key = name.replace(/\[\]$/, '');
      if (name.endsWith('[]')) fields[key] = [...((fields[key] as unknown[]) ?? []), value];
      else fields[key] = value;
    });
    bb.on('file', (name, stream, info) => {
      const chunks: Buffer[] = [];
      stream.on('data', (c: Buffer) => chunks.push(c));
      stream.on('end', () => {
        const data = Buffer.concat(chunks);
        const key = name.replace(/\[\]$/, '');
        (files[key] ??= []).push({ name: info.filename ?? '', type: info.mimeType, size: data.length, data, error: 0 });
      });
    });
    bb.on('close', () => resolve({ fields, files }));
    bb.on('error', (e) => reject(new BadRequestException(`Invalid multipart request: ${(e as Error).message}`)));
    bb.end(buf);
  });
}

/**
 * Negociación de una respuesta remota (texto, XML, CSV, HTML...) contra Accept.
 * Devuelve null si el contenido se manda tal cual.
 */
function negotiateRemote(res: ServiceResponse, accept: string | undefined, wrapper: string): { body: string | Buffer; contentType: string; status: number } | null {
  const ct = (res.contentType || '').split(';')[0].trim().toLowerCase();
  const accepts = (accept ?? '').split(',').map((a) => a.split(';')[0].trim().toLowerCase()).filter(Boolean);
  if (!accepts.length || accepts.includes('*/*') || accepts.includes(ct) || ct === 'text/plain') return null;
  const content = typeof res.content === 'string' ? res.content : res.content == null ? '' : JSON.stringify(res.content);
  let data: unknown;
  if (ct.includes('xml')) {
    // Como simplexml: el elemento raíz no aparece en el resultado.
    const x = xmlToArray(content);
    const keys = x ? Object.keys(x) : [];
    data = x && keys.length === 1 ? x[keys[0]] : x;
    // jsonEncode de DataFormatter usa JSON_NUMERIC_CHECK: los textos numéricos salen como números.
    const numeric = (v: unknown): unknown => {
      if (typeof v === 'string' && /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(v.trim())) return Number(v);
      if (Array.isArray(v)) return v.map(numeric);
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, numeric(x)]));
      return v;
    };
    data = numeric(data);
  }
  else if (ct === 'text/csv') data = csvToArray(content);
  if (data !== undefined && data !== null) {
    const f = formatResponse(data, res.status, accepts.join(','), undefined, wrapper);
    return { body: f.body, contentType: f.contentType, status: f.status };
  }
  if (res.status >= 400) return null;
  return { body: `Content in response can not be resolved to acceptable content type. Original content: ${printR(content)}`, contentType: accepts[0], status: 400 };
}

const VERBS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];
const AUTH_APIS = ['user/session', 'system/admin/session'];

export interface HttpOptions { logger?: boolean; publicBaseUrl?: string }

/** Crea el servidor Fastify con la API /api/v2 y el pipeline de DreamFactory. */
export async function createHttpServer(platform: Platform, opts: HttpOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 64 * 1024 * 1024, routerOptions: { ignoreTrailingSlash: false } });

  // Cuerpos: JSON (vacío permitido), form-urlencoded y texto plano.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
    (req as unknown as RawRequest).rawBody = body as Buffer;
    const s = (body as Buffer).toString('utf8').trim();
    if (!s) return done(null, undefined);
    try { done(null, JSON.parse(s)); } catch { done(new BadRequestException('Invalid JSON in request body.') as unknown as Error, undefined); }
  });
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'buffer' }, (req, body, done) => {
    // El cuerpo original queda aparte para validar firmas (webhooks de Slack, Twilio...).
    (req as unknown as RawRequest).formBody = body as Buffer;
    done(null, Object.fromEntries(new URLSearchParams((body as Buffer).toString('utf8'))));
  });
  app.addContentTypeParser('multipart/form-data', { parseAs: 'buffer' }, (req, body, done) => {
    parseMultipart(req, body as Buffer).then(({ fields, files }) => {
      (req as unknown as RawRequest).uploadedFiles = files;
      done(null, Object.keys(fields).length ? fields : undefined);
    }, (e) => done(e as Error, undefined));
  });
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (req, body, done) => {
    (req as unknown as RawRequest).rawBody = body as Buffer;
    done(null, parseBody(body as Buffer, String(req.headers['content-type'] ?? '')));
  });

  app.setErrorHandler((err, _req, reply) => {
    const r = err instanceof RestException ? err : toRestException(err);
    void reply.status(r.statusCode).header('content-type', 'application/json').send(JSON.stringify(r.toJSON()));
  });

  const prefix = platform.config.apiRoutePrefix;

  app.options(`/${prefix}/*`, async (req, reply) => { await applyCors(platform, req, reply, true); return reply.status(200).send(); });
  app.options(`/${prefix}`, async (req, reply) => { await applyCors(platform, req, reply, true); return reply.status(200).send(); });

  const handler = async (req: FastifyRequest, reply: FastifyReply) => {
    await applyCors(platform, req, reply, false);
    const res = await handleApi(platform, req, prefix, opts);
    const log = logger();
    if (res.status >= 500) {
      const c = res.content as { error?: { message?: unknown } } | null;
      log.error(`${req.method} ${req.url} -> ${res.status}: ${String(c?.error?.message ?? '')}`);
    } else log.debug(`API Request: ${req.method} ${req.url} -> ${res.status}`);
    for (const [k, v] of Object.entries(res.headers)) reply.header(k, v);
    if (res.contentType === 'application/json' && !Buffer.isBuffer(res.content) && !isStream(res.content)) {
      const q = flatQuery(req.query);
      const f = formatResponse(res.content, res.status, q.accept ?? header(req, 'Accept'), q.file, platform.config.resourcesWrapper);
      reply.status(f.status);
      for (const [k, v] of Object.entries(f.headers)) reply.header(k, v);
      reply.header('content-type', f.contentType.startsWith('text/') ? `${f.contentType}; charset=UTF-8` : f.contentType);
      return reply.send(req.method === 'HEAD' ? '' : f.body);
    }
    if (res.negotiate && !Buffer.isBuffer(res.content) && !isStream(res.content)) {
      const q = flatQuery(req.query);
      const n = negotiateRemote(res, q.accept ?? header(req, 'Accept'), platform.config.resourcesWrapper);
      if (n) {
        reply.status(n.status);
        reply.header('content-type', n.contentType.startsWith('text/') ? `${n.contentType}; charset=UTF-8` : n.contentType);
        return reply.send(req.method === 'HEAD' ? '' : n.body);
      }
    }
    reply.status(res.status);
    if (res.contentType) reply.header('content-type', res.contentType);
    if (req.method === 'HEAD') return reply.send('');
    if (res.content === null || res.content === undefined) return reply.send('');
    if (typeof res.content === 'string' || Buffer.isBuffer(res.content) || isStream(res.content)) return reply.send(res.content as never);
    return reply.send(JSON.stringify(res.content));
  };
  app.route({ method: VERBS as never, url: `/${prefix}`, handler });
  app.route({ method: VERBS as never, url: `/${prefix}/*`, handler });

  app.get('/status', async () => ({ platform: { version: platform.config.version, name: 'OpenFactory' } }));
  return app;
}

function isStream(v: unknown): boolean {
  return !!v && typeof v === 'object' && typeof (v as { pipe?: unknown }).pipe === 'function';
}

function flatQuery(q: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries((q ?? {}) as Record<string, unknown>)) out[k] = Array.isArray(v) ? String(v[v.length - 1]) : String(v ?? '');
  return out;
}

function header(req: FastifyRequest, name: string): string | undefined {
  const v = req.headers[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
}

async function handleApi(platform: Platform, req: FastifyRequest, prefix: string, opts: HttpOptions): Promise<ServiceResponse> {
  try {
    const url = new URL(req.url, 'http://x');
    let path = decodeURIComponent(url.pathname).replace(new RegExp(`^/${prefix}/?`), '');
    let version = 'v2';
    const vm = /^(v[0-9.]+)(?:\/|$)/.exec(path);
    if (vm) { version = vm[1]; path = path.slice(vm[0].length); }
    const slash = path.indexOf('/');
    const service = (slash === -1 ? path : path.slice(0, slash)).toLowerCase();
    const resource = slash === -1 ? '' : path.slice(slash + 1);

    // df.verb_override
    let method = req.method.toUpperCase();
    const query = flatQuery(req.query);
    const override = header(req, 'X-HTTP-Method') ?? header(req, 'X-Method-Override') ?? header(req, 'X-HTTP-Method-Override') ?? query.method;
    if (method === 'POST' && override) method = override.toUpperCase();
    if (!VERBS.includes(method)) throw new MethodNotAllowedException(`Invalid or unsupported verb '${method}' used in request.`);

    // df.auth_check
    const body = req.body as Record<string, unknown> | undefined;
    let apiKey = query.api_key || header(req, 'X-DreamFactory-API-Key');
    if (!apiKey && !path.includes('system/app') && body && typeof body === 'object' && typeof body.api_key === 'string') apiKey = body.api_key;
    let token: string | undefined;
    const authz = header(req, 'Authorization');
    if (authz?.startsWith('Bearer ')) token = authz.slice(7);
    token ||= header(req, 'X-DreamFactory-Session-Token') || query.session_token || (typeof body?.session_token === 'string' ? body.session_token : undefined);
    let basic: { user: string; password: string } | null = null;
    if (!token && authz?.startsWith('Basic ')) {
      const [u, ...p] = Buffer.from(authz.slice(6), 'base64').toString('utf8').split(':');
      basic = { user: u, password: p.join(':') };
    }
    const scriptToken = query.script_token || header(req, 'X-DreamFactory-Script-Token');
    const isLogin = method === 'POST' && AUTH_APIS.includes(`${service}/${resource}`.replace(/\/+$/, ''));
    const session = await authenticate(platform, { apiKey, token, basic, scriptToken, isLoginRequest: isLogin });

    const proto = header(req, 'X-Forwarded-Proto') ?? 'http';
    const host = header(req, 'X-Forwarded-Host') ?? header(req, 'Host') ?? 'localhost';
    const baseUrl = opts.publicBaseUrl ?? `${proto}://${host}`;
    const ctx: HandlerContext = { platform, session, db: platform.db, baseUrl, requestUrl: `${baseUrl}${url.pathname}` };

    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v.join(',') : String(v ?? '');
    const sreq = new ServiceRequest(method, query, body, headers, session.requestor);
    sreq.service = service;
    sreq.resource = resource;
    sreq.uri = url.pathname + url.search;
    sreq.apiVersion = version;
    const raw = req as unknown as RawRequest;
    if (raw.rawBody) sreq.content = raw.rawBody;
    if (raw.formBody) sreq.formBody = raw.formBody;
    if (raw.uploadedFiles) sreq.files = raw.uploadedFiles;
    sreq.contentType = header(req, 'Content-Type')?.split(';')[0].trim();

    if (!service) return await index(platform, sreq, ctx);

    // df.access_check
    await accessCheck(platform, session, method, service, resource.replace(/\/+$/, '').toLowerCase() || null);

    const svc = await platform.services.getService(service, ctx);
    return await svc.handle(sreq, resource, ctx);
  } catch (e) {
    const r = toRestException(e);
    if (!(e instanceof RestException)) console.error(e);
    return new ServiceResponse(r.toJSON(), r.statusCode);
  }
}

/** Middleware df.access_check, con los mismos mensajes que DreamFactory. */
export async function accessCheck(platform: Platform, s: SessionContext, method: string, service: string, component: string | null, ignoreTypeExceptions = false): Promise<void> {
  if (s.tokenError) {
    if (s.tokenError.status === 403) throw new ForbiddenException(s.tokenError.message);
    throw new UnauthorizedException(s.tokenError.message);
  }
  let permError: RestException | null = null;
  try {
    const typeName = await platform.services.getServiceTypeByName(service);
    const type = typeName ? platform.services.getServiceType(typeName) : undefined;
    s.checkServicePermission(method, service, component, () => !ignoreTypeExceptions && isAccessException(type, method, component));
    return;
  } catch (e) {
    if (!(e instanceof RestException)) throw e;
    permError = e;
  }
  if (!s.apiKey && !s.token) {
    throw new BadRequestException('No session token (JWT) or API Key detected in request. Please send in X-DreamFactory-Session-Token and/or X-DreamFactory-API-Key request header. You can also use URL query parameters session_token and/or api_key.');
  }
  if (!s.roleId) {
    if (!s.apiKey) throw new BadRequestException("No API Key provided. Please provide a valid API Key using X-DreamFactory-API-Key request header or 'api_key' url query parameter.");
    if (!s.token) throw new BadRequestException("No session token (JWT) provided. Please provide a valid JWT using X-DreamFactory-Session-Token request header or 'session_token' url query parameter.");
    throw new ForbiddenException('Role not found. A role may not be assigned to you or your application.');
  }
  if (!s.role?.is_active) throw new ForbiddenException('Access Forbidden. The role assigned to you or your application or the default role of your application is not active.');
  if (!s.isAuthenticated) throw new UnauthorizedException('Unauthorized. User is not authenticated.');
  if (permError) { permError.message = 'Access Forbidden. ' + permError.message; throw permError; }
  throw new ForbiddenException('Access Forbidden. You do not have enough privileges to access this resource.');
}

/** GET /api/v2: servicios visibles para la sesión y tipos de servicio. */
async function index(platform: Platform, req: ServiceRequest, ctx: HandlerContext): Promise<ServiceResponse> {
  const limited = ['id', 'name', 'label', 'description', 'type'];
  const asked = req.param(ApiOptions.FIELDS)?.split(',').map((s) => s.trim()) ?? limited;
  const fields = asked.filter((f) => limited.includes(f));
  const group = req.param('group');
  const typeFilter = req.param('type');
  let types = platform.services.getServiceTypes(group);
  if (typeFilter) types = types.filter((t) => t.name === typeFilter);
  const typeNames = new Set(types.map((t) => t.name));
  const all = await platform.services.listServices(true);
  const services = all
    .filter((s) => (group || typeFilter ? typeNames.has(s.type) : true))
    .filter((s) => allowsServiceAccess(ctx.session, s.name))
    .map((s) => Object.fromEntries(fields.map((f) => [f, (s as Record<string, unknown>)[f]])));
  return new ServiceResponse({
    services,
    service_types: types.map((t) => ({ name: t.name, label: t.label, group: t.group, description: t.description })),
  });
}

function allowsServiceAccess(s: SessionContext, service: string): boolean {
  if (s.isSysAdmin) return true;
  for (const a of s.role?.services ?? []) {
    if ((a.service ?? '').toLowerCase() === service.toLowerCase() && a.verb_mask) return true;
    if (!a.service && a.verb_mask) return true;
  }
  return false;
}

/** CORS a partir de la tabla cors_config, como el CorsServiceProvider de df-core. */
async function applyCors(platform: Platform, req: FastifyRequest, reply: FastifyReply, preflight: boolean): Promise<void> {
  const origin = header(req, 'Origin');
  if (!origin) return;
  let rows: Record<string, unknown>[];
  try { rows = await platform.db('cors_config').where('enabled', 1); } catch { return; }
  const path = new URL(req.url, 'http://x').pathname.replace(/^\/+/, '');
  for (const r of rows) {
    const p = String(r.path ?? '*');
    const pathOk = p === '*' || new RegExp('^' + p.replace(/^\/+/, '').replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$').test(path);
    if (!pathOk) continue;
    const origins = String(r.origin ?? '').split(',').map((o) => o.trim());
    if (!origins.includes('*') && !origins.includes(origin)) continue;
    reply.header('Access-Control-Allow-Origin', origins.includes('*') && !toBool(r.supports_credentials) ? '*' : origin);
    if (toBool(r.supports_credentials)) reply.header('Access-Control-Allow-Credentials', 'true');
    if (r.exposed_header) reply.header('Access-Control-Expose-Headers', String(r.exposed_header));
    if (preflight) {
      const verbs = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].filter((v) => Number(r.method ?? 0) & verbToMask(v));
      reply.header('Access-Control-Allow-Methods', verbs.join(', '));
      reply.header('Access-Control-Allow-Headers', String(r.header || '*') === '*' ? (header(req, 'Access-Control-Request-Headers') ?? '*') : String(r.header));
      if (Number(r.max_age)) reply.header('Access-Control-Max-Age', String(r.max_age));
    }
    return;
  }
}

export interface InternalRequestOptions {
  parameters?: Record<string, unknown>;
  headers?: Record<string, string>;
  /** Tipo de solicitante (por defecto SCRIPT). */
  requestor?: number;
  /** No revisar permisos del rol en la llamada de primer nivel (tareas programadas por un admin). */
  skipAccessCheck?: boolean;
}

/**
 * Llamada interna a la API desde un script (inlineRequest de DreamFactory): "servicio/recurso?x=1",
 * con la sesión de la petición actual y el tipo de solicitante SCRIPT. Las URL http(s) se piden afuera.
 */
export async function internalRequest(ctx: HandlerContext, method: string, path: string, payload: unknown, opts: InternalRequestOptions = {}): Promise<ServiceResponse> {
  const verb = method.toUpperCase();
  try {
    if (/^https?:\/\//i.test(path)) return await externalRequest(verb, path, payload, opts);
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(opts.parameters ?? {})) if (v !== undefined && v !== null) params[k] = String(v);
    let p = path.trim();
    const q = p.indexOf('?');
    if (q !== -1) {
      for (const [k, v] of new URLSearchParams(p.slice(q + 1))) params[k] = v;
      p = p.slice(0, q);
    }
    p = p.replace(/^\/+/, '').replace(new RegExp(`^${ctx.platform.config.apiRoutePrefix}/`), '').replace(/^v[0-9.]+\//, '');
    const slash = p.indexOf('/');
    const service = (slash === -1 ? p : p.slice(0, slash)).toLowerCase();
    const resource = slash === -1 ? '' : p.slice(slash + 1);
    if (!service) return new ServiceResponse(null);
    const body = payload === null || payload === undefined || payload === '' || (Array.isArray(payload) && payload.length === 0) ? undefined : payload;
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(opts.headers ?? {})) headers[k.toLowerCase()] = String(v);
    const session = Object.create(ctx.session) as SessionContext;
    const requestor = opts.requestor ?? RequestorTypes.SCRIPT;
    session.requestor = requestor;
    const sreq = new ServiceRequest(verb, params, body, headers, requestor);
    sreq.service = service;
    sreq.resource = resource;
    sreq.uri = `/${ctx.platform.config.apiRoutePrefix}/v2/${p}`;
    const sub: HandlerContext = { ...ctx, session };
    if (!opts.skipAccessCheck) await accessCheck(ctx.platform, session, verb, service, resource.replace(/\/+$/, '').toLowerCase() || null);
    const svc = await ctx.platform.services.getService(service, sub);
    const res = await svc.handle(sreq, resource, sub);
    // Los archivos llegan como stream o Buffer; para el script son texto, como el contenido crudo en PHP.
    if (res.content instanceof Readable) {
      const parts: Buffer[] = [];
      for await (const c of res.content) parts.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      res.content = Buffer.concat(parts);
    }
    if (Buffer.isBuffer(res.content)) res.content = res.content.toString('utf8');
    return res;
  } catch (e) {
    const r = toRestException(e);
    return new ServiceResponse(r.toJSON(), r.statusCode);
  }
}

async function externalRequest(method: string, url: string, payload: unknown, opts: InternalRequestOptions): Promise<ServiceResponse> {
  const u = new URL(url);
  for (const [k, v] of Object.entries(opts.parameters ?? {})) u.searchParams.set(k, String(v));
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  let body: string | undefined;
  if (payload !== undefined && payload !== null && payload !== '' && method !== 'GET') {
    body = typeof payload === 'string' ? payload : JSON.stringify(payload);
    if (typeof payload !== 'string' && !Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(u, { method, headers, body });
  const ct = res.headers.get('content-type') ?? 'text/plain';
  const text = await res.text();
  let content: unknown = text;
  if (ct.includes('json')) { try { content = JSON.parse(text); } catch { /* texto */ } }
  if (res.status >= 300) throw new RestException(typeof content === 'string' ? content : JSON.stringify(content), res.status, res.status);
  const outHeaders: Record<string, string> = {};
  res.headers.forEach((v, k) => { if (k !== 'transfer-encoding' && k !== 'content-length' && k !== 'content-encoding') outHeaders[k] = v; });
  return new ServiceResponse(content, res.status, ct.split(';')[0], outHeaders);
}
