import { createHmac, randomBytes } from 'node:crypto';
import { BadRequestException, PlainException, type Row } from '@openfactory/core';

/**
 * Proveedores OAuth de df-oauth (Apache-2.0), escritos desde cero sobre fetch.
 * Las URL por defecto son las de DreamFactory 2.14 salvo donde el proveedor ya las retiró
 * (LinkedIn v1 y Bitbucket OAuth 1.0): ahí se usan las vigentes.
 * Cada URL se puede cambiar con OAUTH_<PROVEEDOR>_<AUTH|TOKEN|USER|EMAILS|REQUEST>_URL
 * (por ejemplo OAUTH_GITHUB_TOKEN_URL), útil para proveedores propios o para pruebas.
 */

/** Usuario que devuelve el proveedor (Laravel\Socialite\Contracts\User). */
export interface OAuthUser {
  id: string;
  nickname: string | null;
  name: string | null;
  email: string | null;
  avatar: string | null;
  token: string;
  /** Respuesta completa del pedido de token (accessTokenResponseBody). */
  response: Row;
}

export interface ProviderConfig { clientId: string; clientSecret: string; redirectUrl: string; customProvider: boolean }

export interface OAuth2Provider {
  kind: 2;
  authUrl(): string;
  tokenUrl(): string;
  scopes: string[];
  scopeSeparator: string;
  /** Datos del usuario a partir del access token. */
  user(token: string): Promise<Omit<OAuthUser, 'token' | 'response'>>;
  /** Autenticación del cliente al pedir el token: en el cuerpo (por defecto) o con Basic. */
  basicAuth?: boolean;
}

export interface OAuth1Provider {
  kind: 1;
  requestUrl(): string;
  authorizeUrl(): string;
  accessUrl(): string;
  user(token: string, secret: string): Promise<Omit<OAuthUser, 'token' | 'response'>>;
}

export type Provider = OAuth2Provider | OAuth1Provider;

function env(provider: string, key: string, def: string): string {
  const name = `OAUTH_${provider.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_${key}_URL`;
  return process.env[name] || def;
}

/** Error de Guzzle (ClientException/ServerException) como lo muestra DreamFactory. */
async function httpError(method: string, url: string, res: Response): Promise<PlainException> {
  const body = await res.text().catch(() => '');
  const kind = res.status >= 500 ? 'Server' : 'Client';
  const short = body.length > 120 ? `${body.slice(0, 120)} (truncated...)` : body;
  return new PlainException(`${kind} error: \`${method} ${url}\` resulted in a \`${res.status} ${res.statusText}\` response:\n${short}\n`, res.status, res.status);
}

export async function httpJson(method: string, url: string, init: { headers?: Record<string, string>; body?: string } = {}): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { Accept: 'application/json', ...init.headers }, body: init.body });
  } catch (e) {
    throw new PlainException(`cURL error: ${(e as Error).message}`, 500, 500);
  }
  if (res.status >= 400) throw await httpError(method, url, res);
  const text = await res.text();
  try { return JSON.parse(text); } catch { return Object.fromEntries(new URLSearchParams(text)); }
}

const str = (v: unknown): string | null => (v === undefined || v === null || v === '' ? null : String(v));

/** Proveedores por tipo de servicio (sin el prefijo oauth_). */
export function makeProvider(type: string, cfg: ProviderConfig): Provider {
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  switch (type) {
    case 'github':
      return {
        kind: 2, scopes: ['user:email'], scopeSeparator: ',',
        authUrl: () => env('github', 'AUTH', 'https://github.com/login/oauth/authorize'),
        tokenUrl: () => env('github', 'TOKEN', 'https://github.com/login/oauth/access_token'),
        async user(token) {
          // GitHub ya no acepta ?access_token=: el token va en el encabezado.
          const h = { Authorization: `token ${token}`, Accept: 'application/vnd.github.v3+json' };
          const u = (await httpJson('GET', env('github', 'USER', 'https://api.github.com/user'), { headers: h })) as Row;
          let email = str(u.email);
          if (!email) {
            try {
              const list = (await httpJson('GET', env('github', 'EMAILS', 'https://api.github.com/user/emails'), { headers: h })) as Row[];
              email = str(list.find((e) => e.primary && e.verified)?.email);
            } catch { /* sin permiso para leer correos */ }
          }
          return { id: String(u.id), nickname: str(u.login), name: str(u.name), email, avatar: str(u.avatar_url) };
        },
      };
    case 'google':
      return {
        kind: 2, scopes: ['openid', 'profile', 'email'], scopeSeparator: ' ',
        authUrl: () => env('google', 'AUTH', 'https://accounts.google.com/o/oauth2/auth'),
        tokenUrl: () => env('google', 'TOKEN', 'https://oauth2.googleapis.com/token'),
        async user(token) {
          const u = (await httpJson('GET', env('google', 'USER', 'https://www.googleapis.com/oauth2/v2/userinfo'), { headers: bearer(token) })) as Row;
          return { id: String(u.id ?? u.sub), nickname: str(u.nickname), name: str(u.name), email: str(u.email), avatar: str(u.picture) };
        },
      };
    case 'facebook':
      return {
        kind: 2, scopes: ['email'], scopeSeparator: ',',
        authUrl: () => env('facebook', 'AUTH', 'https://www.facebook.com/v2.9/dialog/oauth'),
        tokenUrl: () => env('facebook', 'TOKEN', 'https://graph.facebook.com/v2.9/oauth/access_token'),
        async user(token) {
          const base = env('facebook', 'USER', 'https://graph.facebook.com/v2.9/me');
          const u = (await httpJson('GET', `${base}?access_token=${encodeURIComponent(token)}&fields=name,email`)) as Row;
          return { id: String(u.id), nickname: null, name: str(u.name), email: str(u.email), avatar: `https://graph.facebook.com/v2.9/${String(u.id)}/picture?type=normal` };
        },
      };
    case 'linkedin':
      // LinkedIn retiró la API v1 y los permisos r_basicprofile/r_emailaddress: se usa "Sign In with LinkedIn" (OpenID Connect).
      return {
        kind: 2, scopes: ['openid', 'profile', 'email'], scopeSeparator: ' ',
        authUrl: () => env('linkedin', 'AUTH', 'https://www.linkedin.com/oauth/v2/authorization'),
        tokenUrl: () => env('linkedin', 'TOKEN', 'https://www.linkedin.com/oauth/v2/accessToken'),
        async user(token) {
          const u = (await httpJson('GET', env('linkedin', 'USER', 'https://api.linkedin.com/v2/userinfo'), { headers: bearer(token) })) as Row;
          return { id: String(u.sub ?? u.id), nickname: null, name: str(u.name), email: str(u.email), avatar: str(u.picture) };
        },
      };
    case 'microsoft-live':
      if (cfg.customProvider) {
        // MicrosoftLiveIntProvider: URLs tomadas de MS_LIVE_*_URL como en DreamFactory.
        return {
          kind: 2, scopes: ['User.Read User.ReadBasic.All'], scopeSeparator: ',',
          authUrl: () => process.env.MS_LIVE_AUTH_URL || 'https://login.live.com/oauth20_authorize.srf',
          tokenUrl: () => process.env.MS_LIVE_TOKEN_URL || 'https://login.live.com/oauth20_token.srf',
          async user(token) {
            const u = (await httpJson('GET', (process.env.MS_LIVE_USER_URL || 'https://apis.live.net/v5.0/me?access_token=') + token)) as Row;
            const emails = (u.emails as Row | undefined) ?? {};
            return { id: String(u.id), nickname: null, name: str(u.name ?? u.displayName), email: str(emails.preferred ?? emails.account ?? u.userPrincipalName), avatar: null };
          },
        };
      }
      return {
        kind: 2, scopes: ['User.Read User.ReadBasic.All'], scopeSeparator: ',',
        authUrl: () => env('microsoft-live', 'AUTH', 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize'),
        tokenUrl: () => env('microsoft-live', 'TOKEN', 'https://login.microsoftonline.com/common/oauth2/v2.0/token'),
        async user(token) {
          const u = (await httpJson('GET', env('microsoft-live', 'USER', 'https://graph.microsoft.com/v1.0/me'), { headers: bearer(token) })) as Row;
          return { id: String(u.id), nickname: null, name: str(u.displayName), email: str(u.userPrincipalName ?? u.mail), avatar: null };
        },
      };
    case 'bitbucket':
      // Bitbucket retiró la API 1.0 con OAuth 1 que usaba DreamFactory: se usa OAuth 2 y la API 2.0.
      return {
        kind: 2, scopes: [], scopeSeparator: ' ', basicAuth: true,
        authUrl: () => env('bitbucket', 'AUTH', 'https://bitbucket.org/site/oauth2/authorize'),
        tokenUrl: () => env('bitbucket', 'TOKEN', 'https://bitbucket.org/site/oauth2/access_token'),
        async user(token) {
          const u = (await httpJson('GET', env('bitbucket', 'USER', 'https://api.bitbucket.org/2.0/user'), { headers: bearer(token) })) as Row;
          let email: string | null = null;
          try {
            const list = (await httpJson('GET', env('bitbucket', 'EMAILS', 'https://api.bitbucket.org/2.0/user/emails'), { headers: bearer(token) })) as Row;
            const values = (list.values as Row[] | undefined) ?? [];
            email = str((values.find((e) => e.is_primary) ?? values[0])?.email);
          } catch { /* sin permiso email */ }
          return { id: String(u.uuid ?? u.account_id ?? u.id), nickname: str(u.username ?? u.nickname), name: str(u.display_name), email, avatar: str((u.links as Row | undefined)?.avatar && ((u.links as Row).avatar as Row).href) };
        },
      };
    case 'twitter':
      return {
        kind: 1,
        requestUrl: () => env('twitter', 'REQUEST', 'https://api.twitter.com/oauth/request_token'),
        authorizeUrl: () => env('twitter', 'AUTH', 'https://api.twitter.com/oauth/authenticate'),
        accessUrl: () => env('twitter', 'TOKEN', 'https://api.twitter.com/oauth/access_token'),
        async user(token, secret) {
          const url = env('twitter', 'USER', 'https://api.twitter.com/1.1/account/verify_credentials.json');
          const query = { include_email: 'true' };
          const auth = oauth1Header('GET', url, cfg.clientId, cfg.clientSecret, token, secret, query);
          const u = (await httpJson('GET', `${url}?include_email=true`, { headers: { Authorization: auth } })) as Row;
          return { id: String(u.id_str ?? u.id), nickname: str(u.screen_name), name: str(u.name), email: str(u.email), avatar: str(u.profile_image_url_https) };
        },
      };
    default:
      throw new BadRequestException(`Unsupported OAuth provider '${type}'.`);
  }
}

/** Codificación de OAuth 1.0 (RFC 3986). */
export function rfc3986(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Encabezado Authorization de OAuth 1.0a con firma HMAC-SHA1. */
export function oauth1Header(
  method: string, url: string, consumerKey: string, consumerSecret: string,
  token: string | null, tokenSecret: string | null, params: Record<string, string> = {}, extra: Record<string, string> = {},
): string {
  const oauth: Record<string, string> = {
    oauth_consumer_key: consumerKey,
    oauth_nonce: randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_version: '1.0',
    ...extra,
  };
  if (token) oauth.oauth_token = token;
  const all = { ...params, ...oauth };
  const norm = Object.keys(all).sort().map((k) => `${rfc3986(k)}=${rfc3986(all[k])}`).join('&');
  const base = [method.toUpperCase(), rfc3986(url.split('?')[0]), rfc3986(norm)].join('&');
  const key = `${rfc3986(consumerSecret)}&${rfc3986(tokenSecret ?? '')}`;
  oauth.oauth_signature = createHmac('sha1', key).update(base).digest('base64');
  return 'OAuth ' + Object.keys(oauth).sort().map((k) => `${rfc3986(k)}="${rfc3986(oauth[k])}"`).join(', ');
}
