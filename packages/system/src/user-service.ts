import {
  BadRequestException, BaseRestResource, ForbiddenException, InternalServerErrorException, NotImplementedException,
  ServiceTypeGroups, VerbsMask, BaseRestService, hashPassword, nowString, toBool,
  type ConfigHandler, type HandlerContext, type ResourceEntry, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { emailSettings, sendConfirmationEmail } from './email.ts';
import { startSession } from './resources/session.ts';
import { UserPasswordResource, UserProfileResource, UserSessionResource } from './resources/session.ts';
import { catalogEntry } from './catalog.ts';

/** user/register (Register de df-user + Registrar de df-core): registro abierto con confirmación por correo. */
class RegisterResource extends BaseRestResource {
  protected verbAliases: Record<string, string> = { PUT: 'POST', PATCH: 'POST' };

  protected async handlePOST(): Promise<unknown> {
    const p = this.getPayload<Row>();
    const doLogin = this.request.paramBool('login');
    const password = (p.new_password ?? p.password) as string | undefined;
    const data: Row = {
      username: p.username, first_name: p.first_name, last_name: p.last_name, name: p.name, email: p.email, phone: p.phone,
      security_question: p.security_question, security_answer: p.security_answer,
      password, password_confirmation: p.password_confirmation ?? password,
    };
    if (!data.first_name) data.first_name = String(data.email ?? '').split('@')[0];
    if (!data.last_name) {
      const names = String(data.first_name).split('.');
      if (names.length > 1) { data.last_name = names[1]; data.first_name = names[0]; } else data.last_name = names[0];
    }
    if (!data.name) data.name = `${data.first_name} ${data.last_name}`;
    for (const k of Object.keys(data)) if (data[k] === null || data[k] === undefined) delete data[k];

    const cfg = await emailSettings(this.ctx, 'user');
    const errors = await this.validate(data, !cfg.open_reg_email_service_id);
    if (Object.keys(errors).length) throw new BadRequestException('Validation failed', errors);
    const user = await this.create(data, cfg);

    if (doLogin) {
      if (user.confirm_code !== 'y' && user.confirm_code !== null && user.confirm_code !== undefined) {
        return { success: true, confirmation_required: true };
      }
      await startSession(this.ctx, Number(user.id), String(user.email), false, this.ctx.session.appId);
      return { success: true, session_token: this.ctx.session.token };
    }
    return { success: true };
  }

  /** Registrar::validator: mensajes de validación de Laravel. */
  private async validate(d: Row, passwordRequired: boolean): Promise<Record<string, string[]>> {
    const e: Record<string, string[]> = {};
    const add = (f: string, m: string) => { (e[f] ??= []).push(m); };
    const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));
    if (!str(d.name).trim()) add('name', 'The name field is required.');
    else if (str(d.name).length > 255) add('name', 'The name may not be greater than 255 characters.');
    if (!str(d.first_name).trim()) add('first_name', 'The first name field is required.');
    if (!str(d.last_name).trim()) add('last_name', 'The last name field is required.');
    const email = str(d.email);
    if (!email.trim()) add('email', 'The email field is required.');
    else {
      if (!/^[^\s@]+@[^\s@]+$/.test(email)) add('email', 'The email must be a valid email address.');
      if (email.length > 255) add('email', 'The email may not be greater than 255 characters.');
      if (await this.ctx.db('user').where('email', email).first()) add('email', 'The email has already been taken.');
    }
    const username = str(d.username);
    const usernameRequired = this.ctx.platform.config.loginAttribute === 'username';
    if (!username) { if (usernameRequired) add('username', 'The username field is required.'); }
    else {
      if (username.length < 6) add('username', 'The username must be at least 6 characters.');
      if (await this.ctx.db('user').where('username', username).first()) add('username', 'The username has already been taken.');
      if (/\s/.test(username)) add('username', 'The username format is invalid.');
    }
    if (passwordRequired) {
      const pw = str(d.password);
      if (!pw) add('password', 'The password field is required.');
      else {
        if (pw !== str(d.password_confirmation)) add('password', 'The password confirmation does not match.');
        if (pw.length < 6) add('password', 'The password must be at least 6 characters.');
      }
    }
    return e;
  }

  /** Registrar::create. */
  private async create(d: Row, cfg: Row): Promise<Row> {
    if (!toBool(cfg.allow_open_registration)) throw new ForbiddenException('Open Registration is not enabled.');
    const now = nowString();
    const rec: Row = { is_active: true, created_date: now, last_modified_date: now };
    for (const f of ['name', 'username', 'first_name', 'last_name', 'email', 'phone', 'security_question']) if (f in d) rec[f] = d[f];
    if (this.ctx.platform.config.loginAttribute !== 'username' && !rec.username) rec.username = rec.email;
    if (d.security_answer) rec.security_answer = await hashPassword(String(d.security_answer));
    const [id] = await insertId(this.ctx, 'user', rec);
    let user = (await this.ctx.db('user').where('id', id).first()) as Row;
    if (cfg.open_reg_email_service_id) {
      try {
        await sendConfirmationEmail(this.ctx, user, cfg.open_reg_email_service_id, cfg.open_reg_email_template_id, {
          kind: 'register', defaultHeader: 'Confirm your DreamFactory account.',
          missingService: 'No email service configured for user invite. See system configuration.',
        });
      } catch (e) {
        await this.ctx.db('user').where('id', id).delete().catch(() => undefined);
        throw new InternalServerErrorException(`Error processing user confirmation.\n${(e as Error).message}`);
      }
    } else if (d.password) {
      await this.ctx.db('user').where('id', id).update({ password: await hashPassword(String(d.password)) });
    }
    if (cfg.open_reg_role_id) {
      for (const app of (await this.ctx.db('app').select('id')) as Row[]) {
        const exists = await this.ctx.db('user_to_app_to_role').where({ user_id: id, app_id: app.id }).first();
        if (!exists) await this.ctx.db('user_to_app_to_role').insert({ user_id: id, app_id: app.id, role_id: cfg.open_reg_role_id });
      }
    }
    for (const map of (await this.ctx.db('app_role_map').where('service_id', this.service.info.id)) as Row[]) {
      await this.ctx.db('user_to_app_to_role').where({ user_id: id, app_id: map.app_id }).delete();
      await this.ctx.db('user_to_app_to_role').insert({ user_id: id, app_id: map.app_id, role_id: map.role_id });
    }
    user = (await this.ctx.db('user').where('id', id).first()) as Row;
    return user;
  }
}

/** INSERT que devuelve el id en todos los motores. */
async function insertId(ctx: HandlerContext, table: string, rec: Row): Promise<number[]> {
  const r = (await ctx.db(table).insert(rec, ['id'])) as unknown[];
  return r.map((x) => (x && typeof x === 'object' ? Number((x as Row).id) : Number(x)));
}

/** user/custom: ajustes propios del usuario (pendiente). */
class UserCustomResource extends BaseRestResource {
  protected async processRequest(): Promise<unknown> {
    throw new NotImplementedException("The 'custom' resource is not available yet in OpenFactory.");
  }
}

export const USER_RESOURCES: ResourceEntry[] = [
  { name: 'password', label: 'Password', factory: UserPasswordResource as never },
  { name: 'profile', label: 'Profile', factory: UserProfileResource as never },
  { name: 'register', label: 'Register', factory: RegisterResource as never },
  { name: 'session', label: 'Session', factory: UserSessionResource as never },
  { name: 'custom', label: 'Custom', factory: UserCustomResource as never },
];

export class UserService extends BaseRestService {
  resources(): ResourceEntry[] { return USER_RESOURCES; }
}

const USER_CONFIG_FIELDS = [
  'allow_open_registration', 'open_reg_role_id', 'open_reg_email_service_id', 'open_reg_email_template_id',
  'invite_email_service_id', 'invite_email_template_id', 'password_email_service_id', 'password_email_template_id',
  'alt_auth_db_service_id', 'alt_auth_table', 'alt_auth_username_field', 'alt_auth_password_field',
  'alt_auth_email_field', 'alt_auth_other_fields', 'alt_auth_filter',
];

export const userConfigHandler: ConfigHandler = {
  async load(serviceId, ctx) {
    const row = (await ctx.db('user_config').where('service_id', serviceId).first()) as Row | undefined;
    if (!row) return {};
    return { ...row, allow_open_registration: !!Number(row.allow_open_registration), app_role_map: await appRoleMaps(ctx, serviceId) };
  },
  async save(serviceId, config, ctx) {
    // AppRoleMapper::setConfig: el mapa de app a rol se reemplaza completo.
    if (config.app_role_map !== undefined && config.app_role_map !== null) {
      if (!Array.isArray(config.app_role_map)) throw new BadRequestException('App to Role map must be an array.');
      await ctx.db('app_role_map').where('service_id', serviceId).delete();
      for (const m of config.app_role_map as Row[]) {
        await ctx.db('app_role_map').insert({ service_id: serviceId, app_id: m.app_id ?? null, role_id: m.role_id ?? null });
      }
    }
    const data: Row = {};
    for (const f of USER_CONFIG_FIELDS) if (f in config) data[f] = config[f] === '' ? null : config[f];
    if ('allow_open_registration' in data) data.allow_open_registration = data.allow_open_registration ? 1 : 0;
    const exists = await ctx.db('user_config').where('service_id', serviceId).first();
    if (exists) { if (Object.keys(data).length) await ctx.db('user_config').where('service_id', serviceId).update(data); }
    else await ctx.db('user_config').insert({ service_id: serviceId, ...data });
  },
  async remove(serviceId, ctx) {
    await ctx.db('user_config').where('service_id', serviceId).delete();
    await ctx.db('app_role_map').where('service_id', serviceId).delete();
  },
  async schema() { return (catalogEntry('user')?.config_schema ?? []) as unknown[]; },
};

/** AppRoleMap::toArray de los mapas de un servicio. */
export async function appRoleMaps(ctx: { db: HandlerContext['db'] }, serviceId: number): Promise<Row[]> {
  const rows = (await ctx.db('app_role_map').where('service_id', serviceId).orderBy('id')) as Row[];
  return rows.map((r) => ({ id: Number(r.id), service_id: Number(r.service_id), app_id: r.app_id == null ? null : Number(r.app_id), role_id: r.role_id == null ? null : Number(r.role_id) }));
}

/** Servicio user de df-user: login, perfil y contraseña de usuarios. */
export const userServiceType: ServiceTypeDef = {
  name: 'user',
  label: catalogEntry('user')?.label ?? 'User service',
  description: catalogEntry('user')?.description ?? 'User service to allow user management.',
  group: ServiceTypeGroups.USER,
  singleton: true,
  accessExceptions: [
    { verb_mask: VerbsMask.GET | VerbsMask.POST | VerbsMask.PUT | VerbsMask.PATCH | VerbsMask.DELETE, resource: 'session' },
    { verb_mask: VerbsMask.POST, resource: 'password' },
    { verb_mask: VerbsMask.POST, resource: 'register' },
    { verb_mask: VerbsMask.GET | VerbsMask.POST | VerbsMask.PUT | VerbsMask.PATCH, resource: 'profile' },
  ],
  config: userConfigHandler,
  factory: (info: ServiceInfo) => new UserService(info),
};
