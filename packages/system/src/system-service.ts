import {
  BaseRestService, ServiceTypeGroups, VerbsMask,
  type ConfigHandler, type HandlerContext, type ResourceEntry, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { modelResource } from './resource.ts';
import {
  appModel, corsModel, customModel, emailTemplateModel, lookupModel, roleModel,
  roleServiceAccessModel, userAppRoleModel,
} from './models.ts';
import { AdminPasswordResource, AdminProfileResource, AdminSessionResource } from './resources/session.ts';
import { AdminResource, UserResource } from './resources/users.ts';
import {
  CacheResource, ConstantResource, EnvironmentResource, NotYetResource,
  ScriptTypeResource, ServiceResource, ServiceTypeResource,
} from './resources/misc.ts';
import { catalogEntry } from './catalog.ts';
import { EventResource, EventScriptResource } from './resources/scripts.ts';
import { SchedulerResource } from './scheduler.ts';

// Se instancian para que sus reglas apliquen al guardar relaciones anidadas.
void roleServiceAccessModel; void userAppRoleModel;

const R = (name: string, label: string, description: string, factory: ResourceEntry['factory'], extra: Partial<ResourceEntry> = {}): ResourceEntry =>
  ({ name, label, description, factory, ...extra });

/** Recursos del servicio system, en el mismo orden que SystemResourceManager. */
export const SYSTEM_RESOURCES: ResourceEntry[] = [
  R('admin', 'Administrators', 'Allows configuration of system administrators.', AdminResource as never),
  R('admin/password', "Administrator's Password Operations", 'Allows password operations for system administrators.', AdminPasswordResource as never),
  R('admin/profile', "Administrator's Profile Operations", 'Allows profile operations for system administrators.', AdminProfileResource as never),
  R('admin/session', "Administrator's Session Operations", 'Allows session operations for system administrators.', AdminSessionResource as never),
  R('app', 'Apps', 'Allows management of user application(s)', modelResource(appModel)),
  R('cache', 'Cache Administration', 'Allows administration of system-wide and service cache.', CacheResource as never),
  R('constant', 'Constants', 'Read-only listing of constants available for client use.', ConstantResource as never, { readOnly: true }),
  R('cors', 'CORS Configuration', 'Allows configuration of CORS system settings.', modelResource(corsModel)),
  R('custom', 'Custom Settings', 'Allows for creating system-wide custom settings', modelResource(customModel)),
  R('email_template', 'Email Templates', 'Allows configuration of email templates.', modelResource(emailTemplateModel)),
  R('environment', 'Environment', 'Read-only system environment configuration.', EnvironmentResource as never, { singleton: true, readOnly: true }),
  R('event', 'Events', 'Provides a list of system generated events.', EventResource as never),
  R('import', 'Import', 'Allows importing resources.', NotYetResource as never),
  R('lookup', 'Lookup Keys', 'Allows configuration of lookup keys.', modelResource(lookupModel)),
  R('package', 'Package', 'Allows Package import/export', NotYetResource as never),
  R('role', 'Roles', 'Allows role configuration.', modelResource(roleModel)),
  R('scheduler', 'Scheduler Service', 'Scheduled tasks', SchedulerResource as never),
  R('service', 'Services', 'Allows configuration of services.', ServiceResource as never),
  R('service_type', 'Service Types', 'Read-only system service types.', ServiceTypeResource as never, { readOnly: true }),
  R('script_type', 'Script Types', 'Read-only system scripting types.', ScriptTypeResource as never, { readOnly: true }),
  R('event_script', 'Event Scripts', 'Allows registering server-side scripts to system generated events.', EventScriptResource as never),
  R('user', 'User Management', 'Allows user management capability.', UserResource as never),
];

export class SystemService extends BaseRestService {
  resources(): ResourceEntry[] { return SYSTEM_RESOURCES; }
}

const SYSTEM_CONFIG_FIELDS = ['default_app_id', 'invite_email_service_id', 'invite_email_template_id', 'password_email_service_id', 'password_email_template_id'];

/** Configuración del servicio system en la tabla system_config (SystemConfig de df-system). */
export const systemConfigHandler: ConfigHandler = {
  async load(serviceId, ctx) {
    const row = await ctx.db('system_config').where('service_id', serviceId).first();
    return (row ?? {}) as Row;
  },
  async save(serviceId, config, ctx) {
    const data: Row = {};
    for (const f of SYSTEM_CONFIG_FIELDS) if (f in config) data[f] = config[f] === '' ? null : config[f];
    const exists = await ctx.db('system_config').where('service_id', serviceId).first();
    if (exists) { if (Object.keys(data).length) await ctx.db('system_config').where('service_id', serviceId).update(data); }
    else await ctx.db('system_config').insert({ service_id: serviceId, ...data });
  },
  async remove(serviceId, ctx) { await ctx.db('system_config').where('service_id', serviceId).delete(); },
  async schema(ctx: HandlerContext) {
    const base = (catalogEntry('system')?.config_schema ?? []) as Row[];
    const emailTypes = ctx.platform.services.getServiceTypes(ServiceTypeGroups.EMAIL).map((t) => t.name);
    const apps = (await ctx.db('app').select('id', 'name').orderBy('id')) as Row[];
    const emailSvcs = emailTypes.length ? ((await ctx.db('service').select('id', 'label').whereIn('type', emailTypes).orderBy('id')) as Row[]) : [];
    const templates = (await ctx.db('email_template').select('id', 'name').orderBy('id')) as Row[];
    const pick = (rows: Row[], label: string) => [{ label: '', name: null }, ...rows.map((r) => ({ label: r[label], name: r.id }))];
    return base.map((f) => {
      const name = String(f.name);
      let values = f.values;
      if (name === 'default_app_id') values = pick(apps, 'name');
      else if (name.endsWith('_email_service_id')) values = pick(emailSvcs, 'label');
      else if (name.endsWith('_email_template_id')) values = pick(templates, 'name');
      return { ...f, values };
    });
  },
};

export const systemServiceType: ServiceTypeDef = {
  name: 'system',
  label: 'System Management',
  description: 'Service supporting management of the system.',
  group: ServiceTypeGroups.SYSTEM,
  singleton: true,
  accessExceptions: [
    { verb_mask: VerbsMask.GET | VerbsMask.POST | VerbsMask.PUT | VerbsMask.PATCH | VerbsMask.DELETE, resource: 'admin/session' },
    { verb_mask: VerbsMask.POST, resource: 'admin/password' },
    { verb_mask: VerbsMask.GET, resource: 'environment' },
  ],
  config: systemConfigHandler,
  factory: (info: ServiceInfo) => new SystemService(info),
};
