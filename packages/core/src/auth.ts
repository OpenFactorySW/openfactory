import * as bcrypt from '@node-rs/bcrypt';
import type { Knex } from 'knex';
import { SessionContext, type RoleInfo, type UserInfo } from './session.ts';
import { TokenBlacklistedError, TokenExpiredError, TokenInvalidError, md5 } from './jwt.ts';
import { UnauthorizedException } from './errors.ts';
import { RequestorTypes } from './enums.ts';
import { toBool } from './model.ts';
import { decrypt } from './crypto.ts';
import type { Platform } from './platform.ts';

/** Credenciales tal como llegan en la petición HTTP. */
export interface RequestCredentials {
  apiKey?: string | null;
  token?: string | null;
  basic?: { user: string; password: string } | null;
  scriptToken?: string | null;
  /** True en POST a admin/session o user/session: se ignora el JWT entrante. */
  isLoginRequest?: boolean;
}

export async function getAppIdByApiKey(db: Knex, apiKey: string | null | undefined): Promise<number | null> {
  if (!apiKey) return null;
  const row = await db('app').select('id').where('api_key', apiKey).first();
  return row ? Number(row.id) : null;
}

export async function loadUserInfo(db: Knex, userId: number): Promise<(UserInfo & { is_active: boolean }) | null> {
  const u = await db('user').where('id', userId).first();
  if (!u) return null;
  return {
    id: Number(u.id), name: u.name, username: u.username ?? null, first_name: u.first_name ?? null, last_name: u.last_name ?? null,
    email: u.email, is_sys_admin: toBool(u.is_sys_admin), last_login_date: u.last_login_date ?? null, is_active: toBool(u.is_active),
  };
}

export async function loadRoleInfo(db: Knex, roleId: number): Promise<RoleInfo | null> {
  const r = await db('role').where('id', roleId).first();
  if (!r) return null;
  const access = await db('role_service_access as rsa')
    .leftJoin('service as s', 's.id', 'rsa.service_id')
    .where('rsa.role_id', roleId)
    .select('rsa.*', 's.name as service_name');
  return {
    id: Number(r.id), name: r.name, is_active: toBool(r.is_active),
    services: access.map((a: Record<string, unknown>) => ({
      service: (a.service_name as string) ?? null,
      component: (a.component as string) ?? null,
      verb_mask: Number(a.verb_mask ?? 0),
      requestor_mask: Number(a.requestor_mask ?? 1),
      filters: typeof a.filters === 'string' ? safeJson(a.filters) : a.filters ?? null,
      filter_op: (a.filter_op as string) ?? 'and',
    })),
  };
}

function safeJson(s: string): unknown { try { return JSON.parse(s); } catch { return s; } }

export async function getRoleIdByAppAndUser(db: Knex, appId: number, userId: number): Promise<number | null> {
  const r = await db('user_to_app_to_role').select('role_id').where({ app_id: appId, user_id: userId }).first();
  return r ? Number(r.role_id) : null;
}

/** Session::setSessionData: usuario, app, rol efectivo y lookups. */
export async function setSessionData(platform: Platform, s: SessionContext, appId: number | null, userId: number | null): Promise<void> {
  const db = platform.db;
  let roleId: number | null = null;
  if (userId && appId) roleId = await getRoleIdByAppAndUser(db, appId, userId);
  if (!roleId && appId) {
    const app = await db('app').select('role_id').where('id', appId).first();
    roleId = app?.role_id ? Number(app.role_id) : null;
  }
  if (userId) {
    const u = await loadUserInfo(db, userId);
    if (u) { const { is_active: _ignored, ...info } = u; s.user = info; }
  }
  s.appId = appId;
  if (roleId) s.role = await loadRoleInfo(db, roleId);
  await setSessionLookups(platform, s);
}

export async function setSessionLookups(platform: Platform, s: SessionContext): Promise<void> {
  const rows = (await platform.db('lookup').select('*')) as Record<string, unknown>[];
  const add = (l: Record<string, unknown>) => {
    let v = l.value as string | null;
    if (v != null) { try { v = decrypt(v, platform.config.appKey); } catch { /* sin cifrar */ } }
    if (toBool(l.private)) s.secretLookups[l.name as string] = v ?? '';
    else s.lookups[l.name as string] = v ?? '';
  };
  for (const l of rows) if (l.app_id == null && l.role_id == null && l.user_id == null) add(l);
  if (s.appId) for (const l of rows) if (Number(l.app_id) === s.appId) add(l);
  if (s.role) for (const l of rows) if (Number(l.role_id) === s.role.id) add(l);
  if (s.user) for (const l of rows) if (Number(l.user_id) === s.user.id) add(l);
}

/** Middleware df.auth_check: arma la sesión de la petición. */
export async function authenticate(platform: Platform, cred: RequestCredentials): Promise<SessionContext> {
  const s = new SessionContext();
  s.apiKey = cred.apiKey ?? null;
  const appId = await getAppIdByApiKey(platform.db, cred.apiKey);
  const token = cred.isLoginRequest ? null : cred.token ?? null;
  s.token = token;
  if (cred.scriptToken) s.requestor = RequestorTypes.SCRIPT;

  if (token) {
    try {
      const payload = await platform.jwt.verify(token);
      const u = await loadUserInfo(platform.db, Number(payload.user_id));
      if (!u || payload.sub !== md5(u.email)) throw new TokenInvalidError('User verification failed.');
      await setSessionData(platform, s, appId, Number(payload.user_id));
    } catch (e) {
      if (e instanceof TokenExpiredError) {
        s.tokenError = { status: 401, message: `${e.message}: Session expired. Please refresh your token (if still within refresh window) or re-login.` };
      } else if (e instanceof TokenBlacklistedError) {
        s.tokenError = { status: 403, message: `${e.message}: Session terminated. Please re-login.` };
      } else if (e instanceof TokenInvalidError) {
        s.tokenError = { status: 401, message: `Invalid token: ${e.message}` };
      } else throw e;
    }
  } else if (cred.basic && (cred.basic.user || cred.basic.password)) {
    const user = await verifyCredentials(platform.db, { email: cred.basic.user, password: cred.basic.password });
    if (!user) throw new UnauthorizedException('Unauthorized. User credentials did not match.');
    await setSessionData(platform, s, appId, user.id);
  } else if (cred.scriptToken) {
    const data = await platform.cache.get<{ app_id: number | null; user_id: number | null }>(`script-token:${cred.scriptToken}`);
    if (data) await setSessionData(platform, s, data.app_id, data.user_id);
  } else if (appId) {
    await setSessionData(platform, s, appId, null);
  }
  return s;
}

/** Busca un usuario activo por email o username y verifica la contraseña. */
export async function verifyCredentials(
  db: Knex,
  cred: { email?: string; username?: string; password: string; is_sys_admin?: boolean },
): Promise<{ id: number; email: string } | null> {
  const qb = db('user').where('is_active', 1);
  if (cred.username) qb.where('username', cred.username); else qb.where('email', cred.email ?? '');
  if (cred.is_sys_admin !== undefined) qb.where('is_sys_admin', cred.is_sys_admin ? 1 : 0);
  const u = await qb.first();
  if (!u || !u.password) return null;
  // Laravel guarda $2y$; @node-rs/bcrypt verifica $2y$, $2a$ y $2b$ fuera del hilo principal.
  const ok = await bcrypt.verify(cred.password, String(u.password));
  return ok ? { id: Number(u.id), email: u.email } : null;
}

export async function hashPassword(password: string): Promise<string> {
  // Mismo costo y prefijo que Laravel ($2y$, costo 10).
  return bcrypt.hash(password, { cost: 10, version: '2y' });
}

/** Compara una contraseña (o respuesta de seguridad) con su hash bcrypt. */
export async function checkPassword(plain: string, hash: string | null | undefined): Promise<boolean> {
  if (!hash) return false;
  try { return await bcrypt.verify(plain, hash); } catch { return false; }
}
