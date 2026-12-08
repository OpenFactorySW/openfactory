import {
  BaseRestResource, NotImplementedException, ServiceTypeGroups, VerbsMask, BaseRestService,
  type ConfigHandler, type ResourceEntry, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { UserPasswordResource, UserProfileResource, UserSessionResource } from './resources/session.ts';
import { catalogEntry } from './catalog.ts';

/** user/register: el registro abierto llega con el servicio de email. */
class RegisterResource extends BaseRestResource {
  protected async handlePOST(): Promise<unknown> {
    throw new NotImplementedException('Open registration is not available yet in OpenFactory.');
  }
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
    return { ...row, allow_open_registration: !!Number(row.allow_open_registration) };
  },
  async save(serviceId, config, ctx) {
    const data: Row = {};
    for (const f of USER_CONFIG_FIELDS) if (f in config) data[f] = config[f] === '' ? null : config[f];
    if ('allow_open_registration' in data) data.allow_open_registration = data.allow_open_registration ? 1 : 0;
    const exists = await ctx.db('user_config').where('service_id', serviceId).first();
    if (exists) { if (Object.keys(data).length) await ctx.db('user_config').where('service_id', serviceId).update(data); }
    else await ctx.db('user_config').insert({ service_id: serviceId, ...data });
  },
  async remove(serviceId, ctx) { await ctx.db('user_config').where('service_id', serviceId).delete(); },
  async schema() { return (catalogEntry('user')?.config_schema ?? []) as unknown[]; },
};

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
