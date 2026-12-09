import {
  BadRequestException, BaseRestResource, BaseRestService, InternalServerErrorException, NotFoundException, ServiceTypeGroups,
  UnauthorizedException, decrypt, encrypt, getAppIdByApiKey, nowString, toBool,
  type ConfigHandler, type HandlerContext, type Platform, type ResourceEntry, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { MASK, appRoleMaps, catalogEntry, startSession } from '@openfactory/system';
import { Client, EqualityFilter, type Entry } from 'ldapts';

/**
 * Servicios ldap (LDAP estándar) y adldap (Active Directory), escritos desde cero.
 * DreamFactory los trae en df-adldap, que no es libre; aquí se reproduce el comportamiento visible:
 * - Login con POST user/session?service=<nombre> y {username, password}: bind contra el directorio,
 *   usuario "sombra" en DreamFactory y sesión normal.
 * - Rol por defecto en todas las apps, mapa app→rol (app_role_map) y, en AD, rol por grupo.
 * - GET <servicio>/user y <servicio>/group consultan el directorio con la cuenta de servicio.
 *
 * La configuración va en service.config (JSON), porque el esquema del sistema no tiene ldap_config
 * y se decidió no agregar tablas. La contraseña se guarda cifrada con APP_KEY y se enmascara al leer.
 */

export const LDAP_TYPES = ['ldap', 'adldap'];

const FIELDS = ['host', 'port', 'base_dn', 'account_suffix', 'default_role', 'username', 'password', 'map_group_to_role', 'group_role_map', 'use_tls', 'user_attribute', 'timeout'];

function localConfig(raw: unknown): Row {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {};
  } catch { return {}; }
}

function appKey(ctx: HandlerContext): string { return ctx.platform.config.appKey; }

function ldapConfigHandler(type: string): ConfigHandler {
  return {
    async load(serviceId, ctx) {
      const svc = (await ctx.db('service').select('config').where('id', serviceId).first()) as Row | undefined;
      const c = localConfig(svc?.config);
      const out: Row = { service_id: serviceId };
      for (const f of FIELDS) {
        if (f === 'account_suffix' && type !== 'adldap') continue;
        if (f === 'map_group_to_role' && type !== 'adldap') continue;
        out[f] = c[f] ?? null;
      }
      out.default_role = c.default_role == null ? null : Number(c.default_role);
      out.port = c.port == null ? null : Number(c.port);
      if (type === 'adldap') out.map_group_to_role = toBool(c.map_group_to_role);
      out.use_tls = toBool(c.use_tls);
      if (out.password) out.password = MASK;
      out.app_role_map = await appRoleMaps(ctx, serviceId);
      return out;
    },
    async save(serviceId, config, ctx) {
      const svc = (await ctx.db('service').select('config').where('id', serviceId).first()) as Row | undefined;
      const cur = localConfig(svc?.config);
      const next: Row = { ...cur };
      for (const f of FIELDS) {
        if (!(f in config)) continue;
        let v = config[f];
        if (f === 'password') {
          if (v === MASK) continue;
          v = v === null || v === '' ? null : encrypt(String(v), appKey(ctx));
        }
        if (v === null || v === undefined || v === '') delete next[f];
        else next[f] = v;
      }
      const errors: Record<string, string[]> = {};
      if (!next.host) errors.host = ['The host field is required.'];
      if (!next.base_dn) errors.base_dn = ['The base dn field is required.'];
      if (type === 'adldap' && !next.account_suffix) errors.account_suffix = ['The account suffix field is required.'];
      if (Object.keys(errors).length) {
        throw new BadRequestException(`Invalid data supplied. ${Object.values(errors).flat().join(' ')}`, errors);
      }
      if (next.group_role_map !== undefined && !Array.isArray(next.group_role_map)) {
        throw new BadRequestException('Group to Role map must be an array of {dn, role_id}.');
      }
      await ctx.db('service').where('id', serviceId).update({ config: JSON.stringify(next) });
      if (config.app_role_map !== undefined && config.app_role_map !== null) {
        if (!Array.isArray(config.app_role_map)) throw new BadRequestException('App to Role map must be an array.');
        await ctx.db('app_role_map').where('service_id', serviceId).delete();
        for (const m of config.app_role_map as Row[]) {
          await ctx.db('app_role_map').insert({ service_id: serviceId, app_id: m.app_id ?? null, role_id: m.role_id ?? null });
        }
      }
    },
    async remove(serviceId, ctx) {
      await ctx.db('app_role_map').where('service_id', serviceId).delete();
    },
    async schema(ctx) {
      const schema = structuredClone((catalogEntry(type)?.config_schema ?? []) as Row[]);
      const roles = ctx ? ((await ctx.db('role').where('is_active', 1).orderBy('id')) as Row[]) : [];
      for (const f of schema) if (f.name === 'default_role') f.values = roles.map((r) => ({ label: r.name, name: Number(r.id) }));
      return schema;
    },
  };
}

/** Escapa un valor para usarlo dentro de un DN (RFC 4514). */
export function escapeDn(v: string): string {
  return v.replace(/[\\,+"<>;=#]/g, (c) => `\\${c}`).replace(/^ | $/g, (c) => `\\${c}`);
}

/** Dominio a partir de los dc= del DN base (dc=example,dc=org → example.org). */
export function domainFromDn(dn: string): string {
  const parts = dn.split(',').map((p) => p.trim()).filter((p) => /^dc=/i.test(p)).map((p) => p.slice(3));
  return parts.join('.');
}

function first(v: unknown): string | undefined {
  if (Array.isArray(v)) return v.length ? String(v[0]) : undefined;
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  return v === undefined || v === null || v === '' ? undefined : String(v);
}

function list(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  return v === undefined || v === null || v === '' ? [] : [String(v)];
}

export interface LdapUser { dn: string; username: string; email?: string; firstName?: string; lastName?: string; name?: string; groups: string[]; raw: Row }

export class LdapService extends BaseRestService {
  get isAd(): boolean { return this.info.type === 'adldap'; }

  private async rawConfig(ctx: HandlerContext): Promise<Row> {
    const svc = (await ctx.db('service').select('config').where('id', this.info.id).first()) as Row | undefined;
    const c = localConfig(svc?.config);
    if (c.password) {
      try { c.password = decrypt(String(c.password), appKey(ctx)); } catch { /* texto plano */ }
    }
    for (const k of ['host', 'base_dn', 'username', 'password', 'account_suffix']) {
      if (typeof c[k] === 'string') c[k] = ctx.session.replaceLookups(c[k] as string, true);
    }
    return c;
  }

  private url(c: Row): string {
    let host = String(c.host ?? 'localhost');
    if (!/^ldaps?:\/\//i.test(host)) host = `${toBool(c.use_tls) ? 'ldaps' : 'ldap'}://${host}`;
    const u = new URL(host);
    if (c.port && !u.port) u.port = String(c.port);
    return u.toString().replace(/\/$/, '');
  }

  private client(c: Row): Client {
    const timeout = Number(c.timeout ?? process.env.LDAP_TIMEOUT_MS ?? 10000);
    const url = this.url(c);
    // tlsOptions solo con ldaps://: si se pasa, ldapts intenta TLS también en ldap://.
    const tls = url.startsWith('ldaps:') ? { tlsOptions: { rejectUnauthorized: process.env.LDAP_TLS_REJECT_UNAUTHORIZED !== 'false' } } : {};
    return new Client({ url, timeout, connectTimeout: timeout, ...tls });
  }

  /** Nombre con el que se hace bind para un usuario. */
  private bindName(c: Row, username: string): string {
    if (this.isAd) {
      if (username.includes('@') || username.includes('\\')) return username;
      const suffix = String(c.account_suffix ?? '');
      return suffix ? `${username}${suffix.startsWith('@') ? '' : '@'}${suffix}` : username;
    }
    if (username.includes('=')) return username;
    return `${String(c.user_attribute || 'uid')}=${escapeDn(username)},${String(c.base_dn)}`;
  }

  private toUser(e: Entry, username: string): LdapUser {
    const r = e as unknown as Row;
    return {
      dn: e.dn,
      username: first(this.isAd ? r.sAMAccountName : r.uid) ?? username,
      email: first(r.mail) ?? first(r.userPrincipalName),
      firstName: first(r.givenName),
      lastName: first(r.sn),
      name: first(r.displayName) ?? first(r.cn),
      groups: list(r.memberOf),
      raw: r,
    };
  }

  private serviceBindName(c: Row): string {
    const u = String(c.username);
    return this.isAd || !u.includes('=') ? this.bindName(c, u) : u;
  }

  /** Busca el DN del usuario con la cuenta de servicio (o anónimamente). */
  private async lookupDn(c: Row, username: string): Promise<string | null> {
    const client = this.client(c);
    try {
      if (c.username) await client.bind(this.serviceBindName(c), String(c.password ?? ''));
      const attr = String(c.user_attribute || 'uid');
      const { searchEntries } = await client.search(String(c.base_dn), {
        scope: 'sub', filter: new EqualityFilter({ attribute: attr, value: username }).toString(), sizeLimit: 2, attributes: ['dn'],
      });
      return searchEntries.length === 1 ? searchEntries[0].dn : null;
    } catch {
      return null;
    } finally {
      await client.unbind().catch(() => undefined);
    }
  }

  /** Autentica contra el directorio y devuelve los datos del usuario. */
  async authenticate(ctx: HandlerContext, username: string, password: string): Promise<LdapUser> {
    const c = await this.rawConfig(ctx);
    const client = this.client(c);
    try {
      let dn = this.bindName(c, username);
      if (!this.isAd && !username.includes('=')) {
        // LDAP estándar: localizar el DN real del usuario (puede estar en una ou bajo base_dn).
        dn = (await this.lookupDn(c, username)) ?? dn;
      }
      try {
        await client.bind(dn, password);
      } catch (e) {
        if ((e as { code?: number }).code === 49 || /invalid ?credentials/i.test((e as Error).message)) {
          throw new UnauthorizedException('Invalid username and password provided.');
        }
        throw new InternalServerErrorException(`Failed to connect to the directory: ${(e as Error).message}`);
      }
      // Las lecturas posteriores se hacen con la cuenta de servicio si existe (el usuario puede no tener permiso de lectura).
      if (c.username) await client.bind(this.serviceBindName(c), String(c.password ?? '')).catch(() => undefined);
      const attr = this.isAd ? 'sAMAccountName' : String(c.user_attribute || 'uid');
      const account = this.isAd ? username.replace(/@.*$/, '').replace(/^.*\\/, '') : username;
      const filter = username.includes('=') && !this.isAd ? '(objectClass=*)' : new EqualityFilter({ attribute: attr, value: account }).toString();
      const base = username.includes('=') && !this.isAd ? username : String(c.base_dn);
      const scope = username.includes('=') && !this.isAd ? 'base' : 'sub';
      const searchEntries = await client.search(base, { scope, filter, sizeLimit: 1, attributes: ['*', 'memberOf'] })
        .then((r) => r.searchEntries)
        .catch(() => client.search(dn, { scope: 'base', filter: '(objectClass=*)', attributes: ['*', 'memberOf'] }).then((r) => r.searchEntries).catch(() => []));
      const user = searchEntries[0] ? this.toUser(searchEntries[0], account) : { dn, username: account, groups: [], raw: {} };
      if (!this.isAd && !user.groups.length) {
        // LDAP estándar: grupos por member/uniqueMember.
        try {
          const g = await client.search(String(c.base_dn), {
            scope: 'sub', filter: `(|(member=${user.dn})(uniqueMember=${user.dn}))`, attributes: ['dn'],
          });
          user.groups = g.searchEntries.map((x) => x.dn);
        } catch { /* sin grupos */ }
      }
      return user;
    } finally {
      await client.unbind().catch(() => undefined);
    }
  }

  /** Correo del usuario sombra: el del directorio o usuario+servicio@dominio. */
  shadowEmail(c: Row, user: LdapUser): string {
    if (user.email) return user.email;
    const domain = this.isAd ? String(c.account_suffix ?? '').replace(/^@/, '') : domainFromDn(String(c.base_dn ?? ''));
    return `${user.username}+${this.info.name}@${domain || `${this.info.name}.com`}`;
  }

  /** Login con usuario y contraseña del directorio (ADLdap::handleLogin). */
  async handleLogin(ctx: HandlerContext, credentials: { username?: unknown; password?: unknown }, remember: boolean): Promise<unknown> {
    const username = String(credentials.username ?? '').trim();
    const password = String(credentials.password ?? '');
    if (!username || !password) throw new BadRequestException('No username and/or password provided.');
    const c = await this.rawConfig(ctx);
    const user = await this.authenticate(ctx, username, password);
    const row = await this.createShadowUser(ctx, c, user);
    if (!toBool(row.is_active)) throw new UnauthorizedException('User is not active.');
    const appId = await getAppIdByApiKey(ctx.db, ctx.session.apiKey);
    await startSession(ctx, Number(row.id), String(row.email), remember, appId);
    return ctx.session.publicInfo(ctx.platform.host);
  }

  private async setCustom(ctx: HandlerContext, userId: number, name: string, value: string): Promise<void> {
    const now = nowString();
    const has = await ctx.db('user_custom').where({ user_id: userId, name }).first();
    if (has) await ctx.db('user_custom').where({ user_id: userId, name }).update({ value, last_modified_date: now });
    else await ctx.db('user_custom').insert({ user_id: userId, name, value, created_date: now, last_modified_date: now });
  }

  async createShadowUser(ctx: HandlerContext, c: Row, user: LdapUser): Promise<Row> {
    const email = this.shadowEmail(c, user);
    let row = (await ctx.db('user').where('email', email).first()) as Row | undefined;
    const now = nowString();
    const name = user.name ?? ([user.firstName, user.lastName].filter(Boolean).join(' ') || user.username);
    if (!row) {
      await ctx.db('user').insert({
        username: user.username, name, first_name: user.firstName ?? null, last_name: user.lastName ?? null, email,
        is_active: true, created_date: now, last_modified_date: now,
      });
      row = (await ctx.db('user').where('email', email).first()) as Row;
    } else {
      // Los datos del directorio mandan (nombre y apellidos actualizados en cada login).
      await ctx.db('user').where('id', Number(row.id)).update({
        name, first_name: (user.firstName ?? row.first_name ?? null) as string | null, last_name: (user.lastName ?? row.last_name ?? null) as string | null, last_modified_date: now,
      });
    }
    const userId = Number(row.id);
    // Sin columnas adldap/ldap_username en el esquema: se guardan como datos propios del usuario.
    await this.setCustom(ctx, userId, 'adldap', this.info.name);
    await this.setCustom(ctx, userId, 'ldap_username', user.username);
    await ctx.db('user').where('id', userId).update({ confirm_code: null });

    let role = c.default_role ? Number(c.default_role) : null;
    if ((this.isAd ? toBool(c.map_group_to_role) : Array.isArray(c.group_role_map)) && Array.isArray(c.group_role_map)) {
      const groups = user.groups.map((g) => g.toLowerCase());
      const hit = (c.group_role_map as Row[]).find((m) => groups.includes(String(m.dn ?? '').toLowerCase()));
      if (hit?.role_id) role = Number(hit.role_id);
    }
    if (role) {
      for (const app of (await ctx.db('app').select('id')) as Row[]) {
        const has = await ctx.db('user_to_app_to_role').where({ user_id: userId, app_id: app.id }).first();
        if (!has) await ctx.db('user_to_app_to_role').insert({ user_id: userId, app_id: app.id, role_id: role });
        else if (Number(has.role_id) !== role && c.group_role_map) await ctx.db('user_to_app_to_role').where({ id: has.id }).update({ role_id: role });
      }
    }
    for (const m of (await ctx.db('app_role_map').where('service_id', this.info.id)) as Row[]) {
      await ctx.db('user_to_app_to_role').where({ user_id: userId, app_id: m.app_id }).delete();
      await ctx.db('user_to_app_to_role').insert({ user_id: userId, app_id: m.app_id, role_id: m.role_id });
    }
    return (await ctx.db('user').where('id', userId).first()) as Row;
  }

  /** Búsqueda en el directorio con la cuenta de servicio (o anónima). */
  async search(ctx: HandlerContext, kind: 'user' | 'group', name: string | null, attributes: string[]): Promise<Row[]> {
    const c = await this.rawConfig(ctx);
    const client = this.client(c);
    try {
      if (c.username) {
        try {
          await client.bind(this.serviceBindName(c), String(c.password ?? ''));
        } catch (e) {
          throw new InternalServerErrorException(`Failed to bind with the service account: ${(e as Error).message}`);
        }
      }
      let filter: string;
      if (kind === 'user') {
        const attr = this.isAd ? 'sAMAccountName' : String(c.user_attribute || 'uid');
        filter = this.isAd ? '(&(objectCategory=person)(objectClass=user))' : '(|(objectClass=inetOrgPerson)(objectClass=posixAccount)(objectClass=person))';
        if (name) filter = `(&${filter}${new EqualityFilter({ attribute: attr, value: name }).toString()})`;
      } else {
        filter = this.isAd ? '(objectClass=group)' : '(|(objectClass=groupOfNames)(objectClass=groupOfUniqueNames)(objectClass=posixGroup))';
        if (name) filter = `(&${filter}${new EqualityFilter({ attribute: 'cn', value: name }).toString()})`;
      }
      const { searchEntries } = await client.search(String(c.base_dn), { scope: 'sub', filter, attributes: attributes.length ? attributes : ['*'] });
      return searchEntries.map((e) => {
        const out: Row = {};
        for (const [k, v] of Object.entries(e)) if (k !== '*' && !(Array.isArray(v) && !v.length && attributes.includes(k) === false)) out[k] = Array.isArray(v) && v.length === 1 ? v[0] : (Buffer.isBuffer(v) ? v.toString('base64') : v);
        return out;
      });
    } finally {
      await client.unbind().catch(() => undefined);
    }
  }

  resources(): ResourceEntry[] {
    return [
      { name: 'user', label: 'User', description: 'Directory users', factory: LdapUserResource as never },
      { name: 'group', label: 'Group', description: 'Directory groups', factory: LdapGroupResource as never },
    ];
  }

  protected async handleGET(): Promise<unknown> {
    if (this.request.paramBool('as_access_list')) return { resource: await this.accessList(this.ctx) };
    const list = this.resources().map((r) => ({ name: r.name }));
    if (this.request.paramBool('as_list')) return { resource: list.map((r) => r.name) };
    return { resource: list };
  }
}

abstract class LdapDirectoryResource extends BaseRestResource {
  protected abstract kind: 'user' | 'group';
  protected get ldap(): LdapService { return this.service as unknown as LdapService; }

  protected async handleGET(): Promise<unknown> {
    const name = this.resourceParts.length ? this.resourceParts.join('/') : null;
    const fields = String(this.request.param('fields') ?? '').split(',').map((f) => f.trim()).filter((f) => f && f !== '*');
    const rows = await this.ldap.search(this.ctx, this.kind, name, fields);
    if (name) {
      if (!rows.length) throw new NotFoundException(`${this.kind === 'user' ? 'User' : 'Group'} '${name}' not found.`);
      return rows[0];
    }
    if (this.request.paramBool('as_list')) return { resource: rows.map((r) => r.dn) };
    return { resource: rows };
  }
}

class LdapUserResource extends LdapDirectoryResource { protected kind = 'user' as const; }
class LdapGroupResource extends LdapDirectoryResource { protected kind = 'group' as const; }

/** Para system/session: el servicio sabe hacer login con usuario y contraseña. */
export function isLdapLogin(svc: unknown): svc is LdapService { return svc instanceof LdapService; }

function ldapServiceType(name: string): ServiceTypeDef {
  const e = catalogEntry(name);
  return {
    name, label: e?.label ?? name, description: e?.description ?? '', group: ServiceTypeGroups.LDAP,
    singleton: false, dependenciesRequired: null, subscriptionRequired: null, serviceDefinitionEditable: false,
    config: ldapConfigHandler(name),
    factory: (info: ServiceInfo) => new LdapService(info),
  };
}

export function registerLdap(platform: Platform): void {
  for (const t of LDAP_TYPES) platform.services.addType(ldapServiceType(t));
}
