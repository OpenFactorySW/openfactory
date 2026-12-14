import {
  BadRequestException, BaseRestResource, RestException, checkPassword, InternalServerErrorException, NotFoundException, NotImplementedException, ServiceTypeGroups, ServiceUnavailableException, UnauthorizedException,
  clusterPublish, clusterSubscribe, getAppIdByApiKey, hashPassword, nowString, setSessionData, toBool, verifyCredentials,
  type HandlerContext, type Row, type SessionContext,
} from '@openfactory/core';
import {
  CONFIRM_URLS, absoluteUrl, emailSettings, generateConfirmationCode, getEmailService, getEmailTemplate, textFromHtml,
} from '../email.ts';

/**
 * Inicio de sesión como Session::authenticate + setUserInfoWithJWT de df-core:
 * valida credenciales, emite el JWT, actualiza last_login_date y arma la sesión.
 */
export async function login(
  ctx: HandlerContext,
  cred: { email?: string; username?: string; password: string; is_sys_admin?: boolean },
  remember: boolean,
  appId: number | null,
): Promise<boolean> {
  const user = await verifyCredentials(ctx.db, cred);
  if (!user) return false;
  await startSession(ctx, user.id, user.email, remember, appId);
  return true;
}

/**
 * Límite de intentos fallidos de login por cuenta (no existe en DreamFactory 2.14).
 * OF_LOGIN_MAX_ATTEMPTS fallos dentro de OF_LOGIN_LOCK_MINUTES bloquean esa cuenta hasta que pase la ventana.
 * OF_LOGIN_MAX_ATTEMPTS=0 lo desactiva. Se guarda en memoria del proceso (en modo cluster, cada
 * proceso avisa a los demás de cada intento).
 */
const failures = new Map<string, { count: number; first: number }>();
function throttleConfig() {
  const max = Number.parseInt(process.env.OF_LOGIN_MAX_ATTEMPTS ?? '10', 10);
  const minutes = Number.parseInt(process.env.OF_LOGIN_LOCK_MINUTES ?? '15', 10);
  return { max: Number.isFinite(max) ? max : 10, windowMs: (Number.isFinite(minutes) && minutes > 0 ? minutes : 15) * 60_000 };
}
export function assertLoginAllowed(key: string): void {
  const { max, windowMs } = throttleConfig();
  if (max <= 0) return;
  const f = failures.get(key);
  if (!f) return;
  if (Date.now() - f.first > windowMs) { failures.delete(key); return; }
  if (f.count >= max) throw new RestException('Too many failed login attempts. Try again later.', 429);
}
export function recordLoginResult(key: string, ok: boolean): void {
  applyLoginResult(key, ok);
  // En modo cluster los demás procesos también cuentan el intento.
  clusterPublish('login-result', { key, ok });
}
clusterSubscribe('login-result', (m) => {
  const r = m as { key?: unknown; ok?: unknown };
  if (typeof r?.key === 'string') applyLoginResult(r.key, r.ok === true);
});
function applyLoginResult(key: string, ok: boolean): void {
  if (ok) { failures.delete(key); return; }
  const { max, windowMs } = throttleConfig();
  if (max <= 0) return;
  const now = Date.now();
  const f = failures.get(key);
  if (!f || now - f.first > windowMs) failures.set(key, { count: 1, first: now }); else f.count++;
  if (failures.size > 50_000) for (const [k, v] of failures) if (now - v.first > windowMs) failures.delete(k);
}

/** Servicio AD/LDAP con login por usuario y contraseña (lo implementa @openfactory/ldap). */
interface LdapLogin { handleLogin(ctx: HandlerContext, credentials: { username?: unknown; password?: unknown }, remember: boolean): Promise<unknown> }
function isLdapLogin(svc: unknown): svc is LdapLogin {
  return !!svc && typeof (svc as { handleLogin?: unknown }).handleLogin === 'function';
}

export async function startSession(ctx: HandlerContext, userId: number, email: string, remember: boolean, appId: number | null): Promise<void> {
  const { platform } = ctx;
  const forever = remember && platform.config.allowForeverSessions;
  const { token } = await platform.jwt.make(userId, email, forever, ctx.requestUrl);
  // Como Session::authenticate: iniciar sesión confirma la cuenta.
  await ctx.db('user').where('id', userId).update({ last_login_date: nowString(), confirm_code: 'y' });
  const s = ctx.session;
  s.token = token;
  s.user = null;
  s.role = null;
  s.lookups = {};
  s.secretLookups = {};
  await setSessionData(platform, s, appId, userId);
}

function loginCredentials(ctx: HandlerContext, payload: Row, isSysAdmin: boolean) {
  const attr = ctx.platform.config.loginAttribute;
  const cred: { email?: string; username?: string; password: string; is_sys_admin?: boolean } = { password: '' };
  if (attr === 'username') {
    if (!payload.username) throw new BadRequestException('Login request is missing required username.');
    cred.username = String(payload.username);
  } else {
    if (!payload.email) throw new BadRequestException('Login request is missing required email.');
    cred.email = String(payload.email);
  }
  if (!payload.password) throw new BadRequestException('Login request is missing required password.');
  cred.password = String(payload.password);
  // Como DF: user/session solo acepta usuarios no admin; system/admin/session solo admins.
  cred.is_sys_admin = isSysAdmin;
  return cred;
}

/** Servicio que sabe iniciar sesión con OAuth (los tipos oauth_*). */
interface OAuthLogin {
  oauthLogin(ctx: HandlerContext, req: unknown): Promise<unknown>;
  oauthCallback(ctx: HandlerContext, req: unknown): Promise<unknown>;
}
function isOAuthLogin(s: unknown): s is OAuthLogin {
  return !!s && typeof (s as OAuthLogin).oauthLogin === 'function' && typeof (s as OAuthLogin).oauthCallback === 'function';
}

/** user/session y la base de system/admin/session. */
export class UserSessionResource extends BaseRestResource {
  protected isSysAdminLogin = false;

  protected async handleGET(): Promise<unknown> {
    const serviceName = await this.loginServiceName();
    if (serviceName) {
      const { svc, group } = await this.loginService(serviceName);
      if (group !== ServiceTypeGroups.OAUTH || !isOAuthLogin(svc)) {
        throw new BadRequestException('Invalid login service provided. Please use an OAuth service.');
      }
      return svc.oauthLogin(this.ctx, this.request);
    }
    if (!this.ctx.session.isAuthenticated) throw new UnauthorizedException('There is no valid session for the current request.');
    return this.ctx.session.publicInfo(this.ctx.platform.host);
  }

  /** UserSessionResource::getOAuthServiceName: service, o el servicio guardado para el state / oauth_token. */
  protected async loginServiceName(): Promise<string | undefined> {
    const input = (name: string): string | undefined => {
      const p = this.request.payload;
      if (p && typeof p === 'object' && !Array.isArray(p) && !Buffer.isBuffer(p)) {
        const v = (p as Row)[name];
        if (v !== undefined && v !== null && v !== '') return String(v);
      }
      return this.request.param(name);
    };
    const name = input('service');
    if (name) return name;
    const state = input('state') ?? input('oauth_token');
    if (!state) return undefined;
    const key = `oauth_${state}`;
    const v = await this.ctx.platform.cache.get(key);
    await this.ctx.platform.cache.forget(key);
    return typeof v === 'string' && v ? v : undefined;
  }

  protected async loginService(name: string): Promise<{ svc: unknown; group: string | undefined }> {
    const svc = await this.ctx.platform.services.getService(name, this.ctx);
    const type = (svc as { info?: { type?: string } }).info?.type;
    return { svc, group: type ? this.ctx.platform.services.getServiceType(type)?.group : undefined };
  }

  protected async handlePOST(): Promise<unknown> {
    const serviceName = this.isSysAdminLogin ? undefined : await this.loginServiceName();
    if (serviceName) {
      const { svc, group } = await this.loginService(serviceName);
      if (group === ServiceTypeGroups.OAUTH && isOAuthLogin(svc)) {
        return this.request.paramBool('oauth_callback') ? svc.oauthCallback(this.ctx, this.request) : svc.oauthLogin(this.ctx, this.request);
      }
      if (group === ServiceTypeGroups.LDAP && isLdapLogin(svc)) {
        const payload = this.getPayload<Row>();
        return svc.handleLogin(this.ctx, { username: payload.username, password: payload.password }, toBool(payload.remember_me));
      }
      throw new BadRequestException('Invalid login service provided. Please use an OAuth or AD/Ldap service.');
    }
    const payload = this.getPayload<Row>();
    const cred = loginCredentials(this.ctx, payload, this.isSysAdminLogin);
    const appId = await getAppIdByApiKey(this.ctx.db, this.ctx.session.apiKey);
    const key = `${this.isSysAdminLogin ? 'admin' : 'user'}:${String(cred.email ?? cred.username ?? '').toLowerCase()}`;
    assertLoginAllowed(key);
    const ok = await login(this.ctx, cred, toBool(payload.remember_me), appId);
    recordLoginResult(key, ok);
    if (ok) return this.ctx.session.publicInfo(this.ctx.platform.host);
    throw new UnauthorizedException('Invalid credentials supplied.');
  }

  /** Refresca el token (JWTUtilities::refreshToken). */
  protected async handlePUT(): Promise<unknown> {
    const s = this.ctx.session;
    const old = s.token;
    if (!old) throw new UnauthorizedException('No session token (JWT) provided.');
    const p = await this.ctx.platform.jwt.verify(old, true);
    const u = await this.ctx.db('user').where('id', p.user_id).first();
    if (!u) throw new NotFoundException('User not found.');
    if (!toBool(u.is_active)) throw new UnauthorizedException('User is not active.');
    await this.ctx.platform.jwt.invalidate(old);
    const { token } = await this.ctx.platform.jwt.make(Number(u.id), u.email, !!p.forever, this.ctx.requestUrl);
    s.token = token;
    await setSessionData(this.ctx.platform, s, s.appId, Number(u.id));
    return s.publicInfo(this.ctx.platform.host);
  }

  protected async handleDELETE(): Promise<unknown> {
    const s = this.ctx.session;
    if (s.token) await this.ctx.platform.jwt.invalidate(s.token).catch(() => undefined);
    s.token = null;
    s.user = null;
    return { success: true };
  }
}

/** system/admin/session */
export class AdminSessionResource extends UserSessionResource {
  protected isSysAdminLogin = true;

  protected async handleGET(): Promise<unknown> {
    if (!this.ctx.session.isAuthenticated) throw new NotFoundException('No user session found.');
    if (!this.ctx.session.isSysAdmin) throw new UnauthorizedException('You are not authorized to perform this action.');
    return super.handleGET();
  }
}

/** user/profile y system/admin/profile */
export class UserProfileResource extends BaseRestResource {
  protected verbAliases: Record<string, string> = { PUT: 'POST', PATCH: 'POST' };
  protected adminOnly = false;

  protected checkAdmin(): void {
    if (this.adminOnly && !this.ctx.session.isSysAdmin) throw new UnauthorizedException('You are not authorized to perform this action.');
  }

  protected async handleGET(): Promise<unknown> {
    this.checkAdmin();
    const s = this.ctx.session;
    if (!s.user) throw new UnauthorizedException('There is no valid session for the current request.');
    const u = await this.ctx.db('user').where('id', s.user.id).first();
    return {
      username: u.username, first_name: u.first_name, last_name: u.last_name, name: u.name, email: u.email, phone: u.phone,
      security_question: u.security_question, default_app_id: u.default_app_id,
      oauth_provider: u.oauth_provider || '', adldap: u.adldap || '',
    };
  }

  protected async handlePOST(): Promise<unknown> {
    this.checkAdmin();
    const payload = this.getPayload<Row>();
    if (!payload || !Object.keys(payload).length) throw new BadRequestException('No data supplied for operation.');
    const fields = ['username', 'first_name', 'last_name', 'name', 'email', 'phone', 'security_question', 'security_answer', 'default_app_id'];
    const data: Row = {};
    for (const f of fields) if (payload[f] != null) data[f] = payload[f];
    const s = this.ctx.session;
    if (!s.user) throw new NotFoundException('No user session found.');
    const oldEmail = s.user.email;
    if (data.security_answer) data.security_answer = await hashPassword(String(data.security_answer));
    if (Object.keys(data).length) {
      data.last_modified_date = nowString();
      await this.ctx.db('user').where('id', s.user.id).update(data);
    }
    if (s.token && data.email && data.email !== oldEmail) {
      const forever = !!this.ctx.platform.jwt.decode(s.token).forever;
      const { token } = await this.ctx.platform.jwt.make(s.user.id, String(data.email), forever, this.ctx.requestUrl);
      return { success: true, session_token: token };
    }
    return { success: true };
  }
}

export class AdminProfileResource extends UserProfileResource { protected adminOnly = true; }

/** user/password y system/admin/password */
export class UserPasswordResource extends BaseRestResource {
  protected verbAliases: Record<string, string> = { PUT: 'POST', PATCH: 'POST' };
  protected adminOnly = false;

  protected isAllowed(user: Row | undefined): void {
    if (!user) throw new NotFoundException('User not found in the system.');
    if (this.adminOnly && !toBool(user.is_sys_admin)) {
      throw new UnauthorizedException(`You are not authorized to reset/change password for the account ${user.email}`);
    }
  }

  protected async handleGET(): Promise<unknown> { return false; }

  protected async handlePOST(): Promise<unknown> {
    const p = this.getPayload<Row>();
    const s: SessionContext = this.ctx.session;
    const doLogin = this.request.paramBool('login');
    const oldPassword = p.old_password as string | undefined;
    const newPassword = p.new_password as string | undefined;
    if (oldPassword && s.isAuthenticated) {
      const user = await this.ctx.db('user').where('id', s.user!.id).first();
      this.isAllowed(user);
      if (!oldPassword || !newPassword) throw new BadRequestException('Both old and new password are required to change the password.');
      if (!(await checkPassword(oldPassword, user.password))) throw new BadRequestException('The password supplied does not match.');
      return this.setPassword(user, newPassword, doLogin);
    }
    const email = await this.resolveEmail(p);
    if (this.request.paramBool('reset')) return this.passwordReset(email);
    if (p.code) return this.byCode(email, String(p.code), newPassword, doLogin);
    if (p.security_answer) return this.byAnswer(email, String(p.security_answer), newPassword, doLogin);
    throw new BadRequestException('Not enough information provided to change password.');
  }

  private async resolveEmail(p: Row): Promise<string | undefined> {
    if (this.ctx.platform.config.loginAttribute !== 'username') return p.email as string | undefined;
    if (!p.username) throw new BadRequestException('Missing required username.');
    const u = await this.ctx.db('user').select('email').where('username', p.username as string).first();
    if (!u) throw new NotFoundException('The supplied username was not found in the system.');
    return u.email;
  }

  private async setPassword(user: Row, password: string, doLogin: boolean, extra: Row = {}): Promise<Row> {
    if (password.length < 6) throw new BadRequestException('Invalid data supplied. The password must be at least 6 characters.', { password: ['The password must be at least 6 characters.'] });
    const update: Row = { password: await hashPassword(password), last_modified_date: nowString(), ...extra };
    if (!('confirm_code' in extra) && user.confirm_code !== 'y' && user.confirm_code != null) update.confirm_code = null;
    await this.ctx.db('user').where('id', user.id as number).update(update);
    if (doLogin) {
      try {
        await login(this.ctx, { email: String(user.email), password }, false, this.ctx.session.appId);
      } catch (e) {
        throw new InternalServerErrorException(`Password set, but failed to login.\n${(e as Error).message}`);
      }
      return { success: true, session_token: this.ctx.session.token };
    }
    return { success: true };
  }

  private async passwordReset(email: string | undefined): Promise<Row> {
    if (!email) throw new BadRequestException('Missing required email for password reset confirmation.');
    const user = await this.ctx.db('user').where('email', email).first();
    if (!user) throw new NotFoundException('The supplied email was not found in the system.');
    this.isAllowed(user);
    if (user.security_question) return { security_question: user.security_question };
    // Si no hay pregunta de seguridad, se manda un código por correo.
    user.confirm_code = generateConfirmationCode();
    await this.ctx.db('user').where('id', user.id).update({ confirm_code: user.confirm_code, last_modified_date: nowString() });
    if (await this.sendPasswordResetEmail(user)) return { success: true };
    throw new InternalServerErrorException('No security question found or email confirmation available for this user. Please contact your administrator.');
  }

  /** UserPasswordResource::sendPasswordResetEmail de df-system. */
  private async sendPasswordResetEmail(user: Row): Promise<boolean> {
    const cfg = await emailSettings(this.ctx, this.service.info.name === 'system' ? 'system' : 'user');
    if (!cfg.password_email_service_id) return false;
    try {
      const emailService = await getEmailService(this.ctx, cfg.password_email_service_id);
      let data: Row = {};
      if (cfg.password_email_template_id) {
        const t = await getEmailTemplate(this.ctx, cfg.password_email_template_id);
        if (!t) throw new NotFoundException(`Email Template id '${cfg.password_email_template_id}' not found`);
        data = t;
      }
      if (!Object.keys(data).length) throw new ServiceUnavailableException('No data found in default email template for password reset.');
      const email = String(user.email);
      Object.assign(data, {
        to: email, content_header: 'Password Reset', first_name: user.first_name ?? null, last_name: user.last_name ?? null,
        name: user.name ?? null, phone: user.phone ?? null, email,
        link: `${absoluteUrl(this.ctx, CONFIRM_URLS.reset())}?code=${user.confirm_code}&email=${email}&username=${user.username ?? ''}&admin=${toBool(user.is_sys_admin) ? '1' : ''}`,
        confirm_code: user.confirm_code,
      });
      const html = (data.body_html as string | null) ?? null;
      let text = (data.body_text as string | null) ?? null;
      if (!text && html) text = textFromHtml(html);
      await emailService.sendEmail(this.ctx, data, text, html);
      return true;
    } catch (e) {
      throw new InternalServerErrorException(`Error processing password reset.\n${(e as Error).message}`);
    }
  }

  private async byCode(email: string | undefined, code: string, newPassword: string | undefined, doLogin: boolean): Promise<Row> {
    if (!email) throw new BadRequestException('Missing required email for password reset confirmation.');
    if (!newPassword) throw new BadRequestException('Missing new password for reset.');
    if (!code || code === 'y') throw new BadRequestException('Invalid confirmation code.');
    const user = await this.ctx.db('user').where({ email, confirm_code: code }).first();
    if (!user) throw new NotFoundException('The supplied email and/or confirmation code were not found in the system.');
    const last = Date.parse(String(user.last_modified_date ?? '').replace(' ', 'T') + 'Z');
    if (Number.isFinite(last) && Date.now() - last > this.ctx.platform.config.confirmCodeTtl * 60_000) {
      throw new BadRequestException('Confirmation code expired.');
    }
    this.isAllowed(user);
    return this.setPassword(user, newPassword, doLogin, { confirm_code: 'y' });
  }

  private async byAnswer(email: string | undefined, answer: string, newPassword: string | undefined, doLogin: boolean): Promise<Row> {
    if (!email) throw new BadRequestException('Missing required email for password reset confirmation.');
    if (!newPassword) throw new BadRequestException('Missing new password for reset.');
    const user = await this.ctx.db('user').where('email', email).first();
    if (!user) throw new NotFoundException('The supplied email and confirmation code were not found in the system.');
    this.isAllowed(user);
    if (!(await checkPassword(answer, user.security_answer))) throw new BadRequestException('The answer supplied does not match.');
    return this.setPassword(user, newPassword, doLogin);
  }
}

export class AdminPasswordResource extends UserPasswordResource { protected adminOnly = true; }
