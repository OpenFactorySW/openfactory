import { randomBytes } from 'node:crypto';
import {
  BadRequestException, BaseRestResource, BaseRestService, PlainException, ServiceResponse, ServiceTypeGroups,
  VerbsMask, decrypt, getAppIdByApiKey, nowString, toBool,
  type ConfigHandler, type HandlerContext, type Platform, type ResourceEntry, type Row, type ServiceRequest, type ServiceTypeDef,
} from '@openfactory/core';
import { appRoleMaps, catalogEntry, configTableHandler, MASK, startSession, type ConfigTableSpec } from '@openfactory/system';
import { httpJson, makeProvider, oauth1Header, type OAuth1Provider, type OAuth2Provider, type OAuthUser, type Provider } from './providers.ts';

export * from './providers.ts';

/**
 * Servicios oauth_* de df-oauth (Apache-2.0), escritos desde cero:
 * - user/session?service=<nombre> redirige al proveedor (o devuelve la URL si la petición es Ajax).
 * - POST user/session?oauth_callback=true con code y state termina el login, crea el usuario
 *   "sombra" (correo id+servicio@dominio) y devuelve la sesión con oauth_token.
 * - POST <servicio>/sso inicia sesión con una respuesta de token ya obtenida por el cliente.
 */

export const OAUTH_TYPES = ['oauth_bitbucket', 'oauth_facebook', 'oauth_github', 'oauth_google', 'oauth_linkedin', 'oauth_microsoft-live', 'oauth_twitter'];
const CACHE_KEY_PREFIX = 'oauth_';
/** Minutos que vive el state (3 en DreamFactory). */
const STATE_TTL = 3 * 60;

const SPEC: ConfigTableSpec = {
  table: 'oauth_config',
  fields: ['client_id', 'client_secret', 'redirect_url', 'icon_class', 'custom_provider', 'default_role'],
  encrypted: ['client_secret'], masked: ['client_secret'],
  casts: { custom_provider: 'boolean', default_role: 'integer' },
  defaults: { custom_provider: 0 },
};

const LABELS: Record<string, string> = { client_id: 'client id', client_secret: 'client secret', redirect_url: 'redirect url' };

function oauthConfigHandler(type: string): ConfigHandler {
  const base = configTableHandler(type, SPEC);
  return {
    async load(serviceId, ctx) {
      return { ...(await base.load(serviceId, ctx)), app_role_map: await appRoleMaps(ctx, serviceId) };
    },
    async save(serviceId, config, ctx) {
      // OAuthConfig::$rules: client_id, client_secret y redirect_url obligatorios (sobre el registro ya combinado).
      const cur = ((await ctx.db('oauth_config').where('service_id', serviceId).first()) as Row | undefined) ?? {};
      const errors: Record<string, string[]> = {};
      for (const f of ['client_id', 'client_secret', 'redirect_url']) {
        const v = f in config ? (config[f] === MASK ? cur[f] : config[f]) : cur[f];
        if (v === undefined || v === null || String(v).trim() === '') errors[f] = [`The ${LABELS[f]} field is required.`];
      }
      if (Object.keys(errors).length) {
        throw new BadRequestException(`Invalid data supplied. ${Object.values(errors).flat().join(' ')}`, errors);
      }
      await base.save(serviceId, config, ctx);
      // AppRoleMapper: el mapa se reemplaza completo.
      if (config.app_role_map !== undefined && config.app_role_map !== null) {
        if (!Array.isArray(config.app_role_map)) throw new BadRequestException('App to Role map must be an array.');
        await ctx.db('app_role_map').where('service_id', serviceId).delete();
        for (const m of config.app_role_map as Row[]) {
          await ctx.db('app_role_map').insert({ service_id: serviceId, app_id: m.app_id ?? null, role_id: m.role_id ?? null });
        }
      }
    },
    async remove(serviceId, ctx) {
      await ctx.db('oauth_config').where('service_id', serviceId).delete();
      await ctx.db('app_role_map').where('service_id', serviceId).delete();
      await ctx.db('oauth_token_map').where('service_id', serviceId).delete();
    },
    async schema(ctx) {
      // default_role: lista de roles activos (OAuthConfig::prepareConfigSchemaField).
      const schema = structuredClone((catalogEntry(type)?.config_schema ?? []) as Row[]);
      const roles = ctx ? ((await ctx.db('role').where('is_active', 1).orderBy('id')) as Row[]) : [];
      for (const f of schema) {
        if (f.name === 'default_role') f.values = roles.map((r) => ({ label: r.name, name: Number(r.id) }));
      }
      return schema;
    },
  };
}

/** Str::random(40). */
function randomState(len = 40): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = randomBytes(len * 2);
  let out = '';
  for (let i = 0; out.length < len && i < bytes.length; i++) if (bytes[i] < 248) out += chars[bytes[i] % 62];
  return out.padEnd(len, 'a');
}

function htmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

/** RedirectResponse de Symfony: 302 con Location y la misma página HTML. */
export function redirectResponse(url: string): ServiceResponse {
  const u = htmlEscape(url);
  const html = `<!DOCTYPE html>
<html>
    <head>
        <meta charset="UTF-8" />
        <meta http-equiv="refresh" content="0;url=${u}" />

        <title>Redirecting to ${u}</title>
    </head>
    <body>
        Redirecting to <a href="${u}">${u}</a>.
    </body>
</html>`;
  return new ServiceResponse(html, 302, 'text/html; charset=UTF-8', { Location: url });
}

function parseBody(text: string): Row {
  try { const v = JSON.parse(text) as unknown; if (v && typeof v === 'object') return v as Row; } catch { /* urlencoded */ }
  return Object.fromEntries(new URLSearchParams(text));
}

/** Petición que llega a user/session: parámetro o campo del cuerpo. */
function input(req: ServiceRequest, name: string): string | undefined {
  const p = req.payload;
  if (p && typeof p === 'object' && !Array.isArray(p) && !Buffer.isBuffer(p)) {
    const v = (p as Row)[name];
    if (v !== undefined && v !== null && v !== '') return String(v);
  }
  return req.param(name);
}

/** BaseOAuthService. */
export class OAuthService extends BaseRestService {
  protected verbAliases: Record<string, string> = { PUT: 'POST' };

  resources(): ResourceEntry[] {
    return [{ name: 'sso', label: 'Single Sign On', factory: SSOResource as never }];
  }

  get providerName(): string { return this.info.type.replace(/^oauth_/, ''); }

  private async config(ctx: HandlerContext): Promise<Row> {
    const row = ((await ctx.db('oauth_config').where('service_id', this.info.id).first()) as Row | undefined) ?? {};
    let secret = row.client_secret as string | null;
    if (secret) { try { secret = decrypt(secret, ctx.platform.config.appKey); } catch { /* sin cifrar */ } }
    return { ...row, client_secret: secret };
  }

  async provider(ctx: HandlerContext): Promise<{ provider: Provider; cfg: Row }> {
    const cfg = await this.config(ctx);
    const provider = makeProvider(this.providerName, {
      clientId: String(cfg.client_id ?? ''), clientSecret: String(cfg.client_secret ?? ''),
      redirectUrl: String(cfg.redirect_url ?? ''), customProvider: toBool(cfg.custom_provider),
    });
    return { provider, cfg };
  }

  protected async handleGET(): Promise<unknown> {
    if (this.request.paramBool('as_access_list')) return { resource: this.ctx.session.getServicePermissions(this.info.name) ? ['', '*'] : [] };
    return { resource: [{ name: 'sso' }] };
  }

  /** handleLogin: redirige al proveedor y guarda el state (o el token temporal de OAuth 1) por 3 minutos. */
  async oauthLogin(ctx: HandlerContext, req: ServiceRequest): Promise<unknown> {
    const { provider, cfg } = await this.provider(ctx);
    const cache = ctx.platform.cache;
    let url: string;
    if (provider.kind === 2) {
      const state = randomState();
      await cache.put(state, state, STATE_TTL);
      await cache.put(CACHE_KEY_PREFIX + state, this.info.name, STATE_TTL);
      const q = new URLSearchParams();
      q.set('client_id', String(cfg.client_id ?? ''));
      q.set('redirect_uri', String(cfg.redirect_url ?? ''));
      if (provider.scopes.length) q.set('scope', provider.scopes.join(provider.scopeSeparator));
      q.set('response_type', 'code');
      q.set('state', state);
      url = `${provider.authUrl()}?${q.toString()}`;
    } else {
      const reqUrl = provider.requestUrl();
      const auth = oauth1Header('POST', reqUrl, String(cfg.client_id ?? ''), String(cfg.client_secret ?? ''), null, null, {}, { oauth_callback: String(cfg.redirect_url ?? '') });
      const tmp = await oauth1Post(reqUrl, auth, 'getting temporary credentials');
      if (!tmp.oauth_token) throw new PlainException('Error in retrieving temporary credentials.', 500);
      await cache.put(CACHE_KEY_PREFIX + tmp.oauth_token, this.info.name, STATE_TTL);
      await cache.put(`oauth_temp_${String(tmp.oauth_token)}`, String(tmp.oauth_token_secret ?? ''), STATE_TTL);
      url = `${provider.authorizeUrl()}?oauth_token=${encodeURIComponent(String(tmp.oauth_token))}`;
    }
    if ((req.header('x-requested-with') ?? '').toLowerCase() !== 'xmlhttprequest') return redirectResponse(url);
    return { response: { redirect: true, url } };
  }

  /** handleOAuthCallback: valida el state, cambia el code por el token y hace el login. */
  async oauthCallback(ctx: HandlerContext, req: ServiceRequest): Promise<unknown> {
    const { provider, cfg } = await this.provider(ctx);
    const cache = ctx.platform.cache;
    if (provider.kind === 1) {
      const token = input(req, 'oauth_token');
      const verifier = input(req, 'oauth_verifier');
      const secret = token ? await cache.get(`oauth_temp_${token}`) : null;
      if (token) await cache.forget(`oauth_temp_${token}`);
      if (!token || !verifier || secret === null || secret === undefined) {
        throw new PlainException('Temporary identifier passed back by server does not match that of stored temporary credentials. Potential man-in-the-middle.', 500);
      }
      const accUrl = provider.accessUrl();
      const auth = oauth1Header('POST', accUrl, String(cfg.client_id ?? ''), String(cfg.client_secret ?? ''), token, String(secret), { oauth_verifier: verifier });
      const creds = await oauth1Post(accUrl, auth, 'getting token credentials', `oauth_verifier=${encodeURIComponent(verifier)}`);
      const u = await (provider as OAuth1Provider).user(String(creds.oauth_token ?? ''), String(creds.oauth_token_secret ?? ''));
      return this.loginOAuthUser(ctx, { ...u, token: String(creds.oauth_token ?? ''), response: creds });
    }
    // DfOAuthTwoProvider::hasInvalidState
    const state = input(req, 'state') ?? '';
    const cached = state ? await cache.get(state) : null;
    if (state) await cache.forget(state);
    if (!(typeof cached === 'string' && cached.length > 0 && cached === state)) throw new PlainException('', 500);
    const response = await this.accessTokenResponse(provider, cfg, input(req, 'code') ?? '');
    return this.loginFromTokenResponse(ctx, provider, response);
  }

  private async accessTokenResponse(provider: OAuth2Provider, cfg: Row, code: string): Promise<Row> {
    const fields: Record<string, string> = {
      client_id: String(cfg.client_id ?? ''), client_secret: String(cfg.client_secret ?? ''),
      code, redirect_uri: String(cfg.redirect_url ?? ''), grant_type: 'authorization_code',
    };
    const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (provider.basicAuth) {
      headers.Authorization = `Basic ${Buffer.from(`${fields.client_id}:${fields.client_secret}`).toString('base64')}`;
      delete fields.client_secret;
    }
    return (await httpJson('POST', provider.tokenUrl(), { headers, body: new URLSearchParams(fields).toString() })) as Row;
  }

  /** getUserFromTokenResponse + loginOAuthUser. */
  async loginFromTokenResponse(ctx: HandlerContext, provider: Provider, response: Row): Promise<unknown> {
    if (provider.kind !== 2) throw new BadRequestException('Single Sign On is only supported by OAuth 2.0 services.');
    const token = response.access_token == null ? '' : String(response.access_token);
    const u = await provider.user(token);
    return this.loginOAuthUser(ctx, { ...u, token, response });
  }

  /** BaseOAuthService::loginOAuthUser. */
  async loginOAuthUser(ctx: HandlerContext, user: OAuthUser): Promise<unknown> {
    const dfUser = await this.createShadowOAuthUser(ctx, user);
    const id = Number(dfUser.id);
    const map = await ctx.db('oauth_token_map').where({ service_id: this.info.id, user_id: id }).first();
    const response = JSON.stringify(user.response ?? {});
    if (map) await ctx.db('oauth_token_map').where('id', map.id).update({ token: user.token, response });
    else await ctx.db('oauth_token_map').insert({ user_id: id, service_id: this.info.id, token: user.token, response });
    const appId = await getAppIdByApiKey(ctx.db, ctx.session.apiKey);
    await startSession(ctx, id, String(dfUser.email), false, appId);
    // DreamFactory deja confirm_code en null para los usuarios OAuth.
    await ctx.db('user').where('id', id).update({ confirm_code: null });
    const out = ctx.session.publicInfo(ctx.platform.host) as Row;
    out.oauth_token = user.token;
    if (user.response && user.response.id_token !== undefined) out.id_token = user.response.id_token;
    return out;
  }

  /** BaseOAuthService::createShadowOAuthUser. */
  async createShadowOAuthUser(ctx: HandlerContext, user: OAuthUser): Promise<Row> {
    const service = this.info.name;
    let email: string;
    if (!user.email) email = `${user.id}+${service}@${service}.com`;
    else {
      const [local, domain] = user.email.split('@');
      email = `${local}+${service}@${domain ?? ''}`;
    }
    let row = (await ctx.db('user').where('email', email).first()) as Row | undefined;
    if (!row) {
      const fullName = user.name ?? user.nickname ?? email.split('@')[0];
      const [firstName, lastName] = fullName.split(' ');
      const now = nowString();
      await ctx.db('user').insert({
        username: email, name: fullName, first_name: firstName ?? null, last_name: lastName ?? null, email,
        is_active: true, oauth_provider: this.providerName, created_date: now, last_modified_date: now,
      });
      row = (await ctx.db('user').where('email', email).first()) as Row;
    }
    const userId = Number(row.id);
    const cfg = (await ctx.db('oauth_config').where('service_id', this.info.id).first()) as Row | undefined;
    const defaultRole = cfg?.default_role;
    if (defaultRole) {
      // User::applyDefaultUserAppRole: el rol por defecto en las apps donde aún no tiene uno.
      for (const app of (await ctx.db('app').select('id')) as Row[]) {
        const has = await ctx.db('user_to_app_to_role').where({ user_id: userId, app_id: app.id }).first();
        if (!has) await ctx.db('user_to_app_to_role').insert({ user_id: userId, app_id: app.id, role_id: defaultRole });
      }
    }
    // User::applyAppRoleMapByService
    for (const m of (await ctx.db('app_role_map').where('service_id', this.info.id)) as Row[]) {
      await ctx.db('user_to_app_to_role').where({ user_id: userId, app_id: m.app_id }).delete();
      await ctx.db('user_to_app_to_role').insert({ user_id: userId, app_id: m.app_id, role_id: m.role_id });
    }
    return row;
  }
}

async function oauth1Post(url: string, auth: string, what: string, body = ''): Promise<Row> {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  } catch (e) {
    throw new PlainException(`cURL error: ${(e as Error).message}`, 500);
  }
  const text = await res.text();
  if (res.status >= 300) throw new PlainException(`Received HTTP status code [${res.status}] with message "${text}" when ${what}.`, 500);
  return parseBody(text);
}

/** Recurso sso: login con una respuesta de token obtenida por el cliente. */
class SSOResource extends BaseRestResource {
  protected async handleGET(): Promise<unknown> { return { resource: [] }; }

  protected async handlePOST(): Promise<unknown> {
    const svc = this.service as OAuthService;
    const payload = this.request.payload;
    const data = payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Row) : {};
    const { provider } = await svc.provider(this.ctx);
    return svc.loginFromTokenResponse(this.ctx, provider, data);
  }
}

function oauthServiceType(name: string): ServiceTypeDef {
  const e = catalogEntry(name);
  return {
    name, label: e?.label ?? name, description: e?.description ?? '', group: ServiceTypeGroups.OAUTH,
    singleton: false, dependenciesRequired: e?.dependencies_required ?? null, subscriptionRequired: e?.subscription_required ?? null,
    serviceDefinitionEditable: e?.service_definition_editable ?? false,
    accessExceptions: [{ verb_mask: VerbsMask.POST, resource: 'sso' }],
    config: oauthConfigHandler(name),
    factory: (info) => new OAuthService(info),
  };
}

export function registerOAuth(platform: Platform): void {
  for (const t of OAUTH_TYPES) platform.services.addType(oauthServiceType(t));
}
