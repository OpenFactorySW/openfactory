import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException, BaseRestService, ServiceResponse, exceptionToResponse, SessionContext, UnauthorizedException, VerbsMask, accessCheck, setSessionData,
  type HandlerContext, type Row, type ServiceInfo, type ServiceRequest, type ServiceTypeDef,
} from '@openfactory/core';
import { catalogEntry } from '@openfactory/system';
import { configHandler, ctxSettings, readRaw, type ConfigSpec } from './config.ts';

/**
 * Webhooks entrantes (tipo "webhook"), propio de OpenFactory: una URL pública /api/v2/{servicio}[/{nombre}] que
 * recibe eventos de terceros (GitHub, Stripe, Slack, Shopify, Mercado Pago...) y dispara los scripts de eventos
 * {servicio}.{verbo}.pre_process, {servicio}.{nombre}.{verbo}.pre_process, etc. El servicio valida la firma
 * antes de correr cualquier script; con "api_key" se usan los roles de siempre.
 */

export const AUTH_MODES = ['none', 'api_key', 'token', 'hmac_sha256', 'github', 'stripe', 'slack'] as const;
type AuthMode = (typeof AUTH_MODES)[number];

export const WEBHOOK_SPEC: ConfigSpec = {
  fields: ['auth', 'secret', 'signature_header', 'tolerance', 'endpoints', 'app_id'],
  secrets: ['secret'],
  integers: ['tolerance', 'app_id'],
  lists: ['endpoints'],
  defaults: { auth: 'hmac_sha256', tolerance: 300 },
  validate(cfg) {
    const auth = String(cfg.auth ?? 'hmac_sha256');
    if (!(AUTH_MODES as readonly string[]).includes(auth)) throw new BadRequestException(`Authentication must be one of: ${AUTH_MODES.join(', ')}.`);
    if (!['none', 'api_key'].includes(auth) && !cfg.secret) throw new BadRequestException('A secret is required for this authentication mode.');
    for (const e of (cfg.endpoints as string[] | null) ?? []) {
      if (!/^[\w.-]+$/.test(e)) throw new BadRequestException(`Endpoint names can only have letters, numbers, ".", "-" and "_" (got '${e}').`);
    }
  },
};

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function hmac(secret: string, data: Buffer | string): { hex: string; base64: string } {
  const d = createHmac('sha256', secret).update(data).digest();
  return { hex: d.toString('hex'), base64: d.toString('base64') };
}

function header(req: ServiceRequest, name: string): string {
  return req.headers[name.toLowerCase()] ?? '';
}

/** Cuerpo exacto tal como llegó (la firma se calcula sobre los bytes, no sobre el JSON ya convertido). */
function rawBody(req: ServiceRequest): Buffer {
  if (req.content) return Buffer.isBuffer(req.content) ? req.content : Buffer.from(String(req.content));
  if (req.formBody) return req.formBody;
  const p = req.payload;
  if (p === undefined || p === null) return Buffer.alloc(0);
  return Buffer.from(typeof p === 'string' ? p : JSON.stringify(p));
}

function fresh(ts: number, tolerance: number): void {
  if (!Number.isFinite(ts)) throw new UnauthorizedException('Missing or invalid webhook timestamp.');
  if (tolerance > 0 && Math.abs(Date.now() / 1000 - ts) > tolerance) throw new UnauthorizedException('Webhook timestamp is too old.');
}

/** Valida la petición según el modo configurado; lanza 401 si no corresponde. */
export function verifySignature(mode: AuthMode, cfg: Row, req: ServiceRequest): void {
  const secret = String(cfg.secret ?? '');
  const tolerance = cfg.tolerance === null || cfg.tolerance === undefined ? 300 : Number(cfg.tolerance);
  const raw = rawBody(req);
  const bad = () => new UnauthorizedException('Invalid webhook signature.');
  switch (mode) {
    case 'none':
    case 'api_key':
      return;
    case 'token': {
      const h = cfg.signature_header ? header(req, String(cfg.signature_header)) : header(req, 'x-webhook-token');
      const given = [h, req.param('token') ?? '', req.param('hub.verify_token') ?? ''].filter(Boolean);
      if (!given.some((g) => safeEqual(g, secret))) throw new UnauthorizedException('Invalid or missing webhook token.');
      return;
    }
    case 'hmac_sha256': {
      const name = String(cfg.signature_header || 'x-signature-256');
      const given = header(req, name).replace(/^sha256=/i, '').trim();
      if (!given) throw new UnauthorizedException(`Missing ${name} header.`);
      const d = hmac(secret, raw);
      if (!safeEqual(given.toLowerCase(), d.hex) && !safeEqual(given, d.base64)) throw bad();
      return;
    }
    case 'github': {
      const given = header(req, 'x-hub-signature-256');
      if (!given) throw new UnauthorizedException('Missing X-Hub-Signature-256 header.');
      if (!safeEqual(given, `sha256=${hmac(secret, raw).hex}`)) throw bad();
      return;
    }
    case 'stripe': {
      const parts = header(req, 'stripe-signature').split(',').map((p) => p.trim().split('='));
      const t = parts.find(([k]) => k === 't')?.[1];
      const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
      if (!t || !sigs.length) throw new UnauthorizedException('Missing Stripe-Signature header.');
      fresh(Number(t), tolerance);
      const expected = hmac(secret, Buffer.concat([Buffer.from(`${t}.`), raw])).hex;
      if (!sigs.some((s) => safeEqual(s, expected))) throw bad();
      return;
    }
    case 'slack': {
      const ts = header(req, 'x-slack-request-timestamp');
      const given = header(req, 'x-slack-signature');
      if (!ts || !given) throw new UnauthorizedException('Missing X-Slack-Signature or X-Slack-Request-Timestamp header.');
      fresh(Number(ts), tolerance);
      if (!safeEqual(given, `v0=${hmac(secret, Buffer.concat([Buffer.from(`v0:${ts}:`), raw])).hex}`)) throw bad();
      return;
    }
  }
}

export class WebhookService extends BaseRestService {
  async handle(req: ServiceRequest, resourcePath: string, ctx: HandlerContext): Promise<ServiceResponse> {
    let sub = ctx;
    try {
      const cfg = await ctxSettings(ctx, this.info.id, WEBHOOK_SPEC);
      const mode = String(cfg.auth ?? 'hmac_sha256') as AuthMode;
      const component = resourcePath.replace(/^\/+|\/+$/g, '').toLowerCase() || null;
      // El editor de roles pide ?as_access_list: eso sí necesita una sesión válida. Un administrador (API Docs,
      // pruebas) no necesita firma.
      if (mode === 'api_key' || req.paramBool('as_access_list')) await accessCheck(ctx.platform, ctx.session, req.method, this.info.name, component, true);
      else if (!ctx.session.isSysAdmin) verifySignature(mode, cfg, req);
      // Los scripts corren con el rol de la app configurada (para llamar a otros servicios).
      const appId = (await readRaw(ctx.db, this.info.id)).app_id;
      if (mode !== 'api_key' && appId) {
        const session = new SessionContext();
        await setSessionData(ctx.platform, session, Number(appId), null);
        session.requestor = ctx.session.requestor;
        sub = { ...ctx, session };
      }
    } catch (e) {
      return exceptionToResponse(e);
    }
    return super.handle(req, resourcePath, sub);
  }

  async accessList(ctx: HandlerContext): Promise<string[]> {
    const list: string[] = [];
    if (ctx.session.getServicePermissions(this.info.name)) list.push('', '*');
    let cfg: Row = {};
    try { cfg = await ctxSettings(ctx, this.info.id, WEBHOOK_SPEC); } catch { /* sin configuración */ }
    for (const e of (cfg.endpoints as string[] | null) ?? []) if (ctx.session.getServicePermissions(this.info.name, e)) list.push(e);
    return list;
  }

  protected eventTargets(): { name: string; resource: string }[] {
    if (this.resource) return [{ name: `${this.info.name}.${this.resourcePath.replace(/\//g, '.').toLowerCase()}`, resource: '' }];
    return [{ name: this.info.name, resource: '' }];
  }

  private ok(): unknown {
    // Handshake de verificación (Meta/WhatsApp, Strava...): se devuelve el desafío tal cual.
    const challenge = this.request.param('hub.challenge');
    if (this.action === 'GET' && challenge) return new ServiceResponse(challenge, 200, 'text/plain');
    return { received: true, id: randomUUID() };
  }

  protected async handleGET(): Promise<unknown> { return this.ok(); }
  protected async handlePOST(): Promise<unknown> { return this.ok(); }
  protected async handlePUT(): Promise<unknown> { return this.ok(); }
  protected async handlePATCH(): Promise<unknown> { return this.ok(); }
  protected async handleDELETE(): Promise<unknown> { return this.ok(); }
}

export function webhookServiceType(): ServiceTypeDef {
  const e = catalogEntry('webhook');
  const ALL = VerbsMask.GET | VerbsMask.POST | VerbsMask.PUT | VerbsMask.PATCH | VerbsMask.DELETE;
  return {
    name: 'webhook', label: e?.label ?? 'Incoming Webhook', description: e?.description ?? '', group: e?.group ?? 'Messaging', singleton: false,
    dependenciesRequired: null, subscriptionRequired: null, serviceDefinitionEditable: false,
    // La URL es pública: quien llama no tiene API key. El servicio valida la firma (o los roles, con "api_key").
    accessExceptions: [{ verb_mask: ALL, resource: '*' }],
    config: configHandler('webhook', WEBHOOK_SPEC),
    factory: (info: ServiceInfo) => new WebhookService(info),
  };
}
