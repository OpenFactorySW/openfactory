import { nowString,
  ApiOptions, BaseRestResource, ForbiddenException, NotFoundException, NotImplementedException, ServiceTypeGroups, toBool,
  type HandlerContext, type Knex, type ModelContext, type Row, type ServiceTypeDef,
} from '@openfactory/core';
import { SystemResource, ReadOnlyResource, WRAPPER, filterFields } from '../resource.ts';
import { appModel, serviceModel } from '../models.ts';
import { catalogEntry } from '../catalog.ts';

/** system/service: la configuración propia de cada tipo vive en su tabla *_config. */
export class ServiceResource extends SystemResource {
  readonly model = serviceModel;

  private typeOf(name: unknown): ServiceTypeDef | undefined {
    return typeof name === 'string' ? this.ctx.platform.services.getServiceType(name) : undefined;
  }

  protected async decorate(rows: Row[]): Promise<Row[]> {
    for (const r of rows) {
      if (!('config' in r)) continue;
      let type = r.type as string | undefined;
      if (!type && r.id != null) type = (await this.ctx.db('service').select('type').where('id', r.id as number).first())?.type;
      const handler = this.typeOf(type)?.config;
      const local = r.config && typeof r.config === 'object' ? (r.config as Row) : {};
      r.config = handler && r.id != null ? { ...local, ...(await handler.load(Number(r.id), this.ctx)) } : local;
    }
    return rows;
  }

  private splitConfig(rec: Row, type: string | undefined): { data: Row; config?: Row } {
    if (!('config' in rec)) return { data: rec };
    const handler = this.typeOf(type)?.config;
    const { config, ...data } = rec;
    if (handler) return { data, config: (config ?? {}) as Row };
    return { data: { ...data, config }, config: undefined };
  }

  protected async createRecord(rec: Row, ctx: ModelContext, trx: Knex): Promise<unknown> {
    // Servicio y configuración en una sola transacción: si la configuración falla, el servicio no queda creado.
    if (!(trx as Knex & { isTransaction?: boolean }).isTransaction) return trx.transaction((t) => this.createRecord(rec, ctx, t));
    const { data, config } = this.splitConfig(rec, rec.type as string);
    const id = await this.model.createOne(data, ctx, trx);
    if (config) await this.typeOf(rec.type)!.config!.save(Number(id), config, { ...this.ctx, db: trx });
    return id;
  }

  protected async updateRecord(id: unknown, rec: Row, ctx: ModelContext, trx: Knex): Promise<void> {
    if (!(trx as Knex & { isTransaction?: boolean }).isTransaction) return trx.transaction((t) => this.updateRecord(id, rec, ctx, t));
    const cur = await trx('service').where('id', id as number).first();
    if (!cur) throw new NotFoundException(`Record with identifier '${String(id)}' not found.`);
    const { data, config } = this.splitConfig(rec, (rec.type as string) ?? cur.type);
    if (Object.keys(data).length) await this.model.updateOne(id, data, ctx, trx);
    else if (!config) await this.model.updateOne(id, data, ctx, trx);
    if (config) {
      await this.typeOf((rec.type as string) ?? cur.type)!.config!.save(Number(id), config, { ...this.ctx, db: trx });
      // Como Eloquent al guardar la configuración: el servicio queda modificado por el usuario actual.
      if (!Object.keys(data).length && ctx.session.user) {
        await trx('service').where('id', id as number).update({ last_modified_date: nowString(), last_modified_by_id: ctx.session.user.id });
      }
    }
    this.ctx.platform.services.purge(cur.name);
  }

  protected async deleteRecord(id: unknown, ctx: ModelContext, trx: Knex): Promise<Row> {
    const cur = await trx('service').where('id', id as number).first();
    if (cur && !toBool(cur.deletable)) {
      // DreamFactory 2.14 lo permite y deja la instancia inservible; aquí se protege.
      throw new ForbiddenException(`Service '${cur.name}' can not be deleted.`);
    }
    if (cur) await this.typeOf(cur.type)?.config?.remove?.(Number(id), { ...this.ctx, db: trx });
    const out = await this.model.deleteOne(id, this.request, ctx, trx);
    if (cur) this.ctx.platform.services.purge(cur.name);
    return out;
  }
}

/** Representación pública de un tipo de servicio (ServiceType::toArray). */
export async function serviceTypeInfo(t: ServiceTypeDef, ctx: Parameters<NonNullable<ServiceTypeDef['config']>['load']>[1]): Promise<Row> {
  const schema = t.config?.schema ? await t.config.schema(ctx) : (catalogEntry(t.name)?.config_schema ?? null);
  return {
    name: t.name, label: t.label, description: t.description, group: t.group, singleton: !!t.singleton,
    dependencies_required: t.dependenciesRequired ?? null, subscription_required: t.subscriptionRequired ?? null,
    service_definition_editable: !!t.serviceDefinitionEditable, config_schema: schema,
  };
}

export class ServiceTypeResource extends ReadOnlyResource {
  protected async list(): Promise<Row[]> {
    const group = this.request.param('group');
    const types = this.ctx.platform.services.getServiceTypes(group);
    return Promise.all(types.map((t) => serviceTypeInfo(t, this.ctx)));
  }
}

/** Tipos de script. TypeScript es un agregado de OpenFactory. */
export const SCRIPT_TYPES: Row[] = [
  { name: 'nodejs', label: 'Node.js', description: 'Server-side JavaScript handler using the Node.js engine.', sandboxed: false, supports_inline_execution: false },
  { name: 'php', label: 'PHP', description: 'Script handler using native PHP.', sandboxed: false, supports_inline_execution: false },
  { name: 'python', label: 'Python', description: 'Script handler using native Python.', sandboxed: false, supports_inline_execution: false },
  { name: 'typescript', label: 'TypeScript', description: 'Server-side TypeScript handler using the Node.js engine.', sandboxed: false, supports_inline_execution: false },
  { name: 'go', label: 'Go', description: 'Script handler written in Go, compiled on the server with the go toolchain.', sandboxed: false, supports_inline_execution: false },
  { name: 'rust', label: 'Rust', description: 'Script handler written in Rust, compiled on the server with cargo.', sandboxed: false, supports_inline_execution: false },
  { name: 'v8js', label: 'V8js', description: 'Server-side JavaScript handler using the V8js engine.', sandboxed: true, supports_inline_execution: false },
];

/** Versión del intérprete o compilador de cada tipo de script (la registra el paquete de scripts). */
export type ScriptVersionProvider = () => Promise<Record<string, { command: string; version: string | null; error?: string; error_code?: string; env?: string; env_set?: boolean }>>;
let versionProvider: ScriptVersionProvider | null = null;
export function onScriptTypeVersions(fn: ScriptVersionProvider): void { versionProvider = fn; }

/** system/script_type. Con ?versions=true agrega a cada tipo el comando y la versión instalada (extensión de OpenFactory). */
export class ScriptTypeResource extends ReadOnlyResource {
  protected async list(): Promise<Row[]> {
    // Las rutas de los ejecutables solo las ven los administradores.
    if (!this.request.paramBool('versions') || !versionProvider || !this.ctx.session.isSysAdmin) return SCRIPT_TYPES;
    const v = await versionProvider();
    return SCRIPT_TYPES.map((t) => ({ ...t, ...(v[String(t.name)] ?? { command: null, version: null }) }));
  }
}

export class ConstantResource extends ReadOnlyResource {
  protected async list(): Promise<Row[]> { return []; }
}

/** Environment::getOAuthServices: servicios OAuth activos para la pantalla de login. */
async function oauthLoginServices(ctx: HandlerContext): Promise<Row[]> {
  const types = ctx.platform.services.getServiceTypes(ServiceTypeGroups.OAUTH).map((t) => t.name);
  if (!types.length) return [];
  const rows = (await ctx.db('service').select('id', 'name', 'type', 'label').whereIn('type', types).where('is_active', 1).orderBy('id')) as Row[];
  const out: Row[] = [];
  for (const o of rows) {
    const cfg = (await ctx.db('oauth_config').select('icon_class').where('service_id', Number(o.id)).first().catch(() => undefined)) as Row | undefined;
    out.push({
      path: `user/session?service=${String(o.name).toLowerCase()}`, name: o.name, label: o.label,
      verb: ['GET', 'POST'], type: o.type, icon_class: cfg?.icon_class ?? null,
    });
  }
  return out;
}

/** Servicios AD/LDAP activos (Environment::getAdLdapServices). */
async function ldapLoginServices(ctx: HandlerContext): Promise<Row[]> {
  const types = ctx.platform.services.getServiceTypes(ServiceTypeGroups.LDAP).map((t) => t.name);
  if (!types.length) return [];
  const rows = (await ctx.db('service').select('name', 'type', 'label').whereIn('type', types).where('is_active', 1).orderBy('id')) as Row[];
  return rows.map((l) => ({
    path: `user/session?service=${String(l.name).toLowerCase()}`, name: l.name, label: l.label, verb: 'POST',
    payload: { username: 'string', password: 'string', service: l.name, remember_me: 'bool' },
  }));
}

/** system/environment: lo que necesita la pantalla de login y, para admins, datos de la plataforma. */
export class EnvironmentResource extends BaseRestResource {
  protected async handleGET(): Promise<unknown> {
    const { platform, session, db, baseUrl } = this.ctx;
    const cfg = platform.config;
    let openReg = false;
    let openRegEmail: unknown = null;
    try {
      const userSvc = await db('service').where('type', 'user').first();
      const uc = userSvc ? await db('user_config').where('service_id', userSvc.id).first() : null;
      if (uc) { openReg = toBool(uc.allow_open_registration); openRegEmail = uc.open_reg_email_service_id ?? null; }
    } catch { /* tabla sin datos */ }
    const payload = cfg.loginAttribute === 'username'
      ? { username: 'string', password: 'string', remember_me: 'bool' }
      : { email: 'string', password: 'string', remember_me: 'bool' };
    const out: Row = {
      authentication: {
        admin: { path: 'system/admin/session', verb: 'POST', payload },
        user: { path: 'user/session', verb: 'POST', payload },
        oauth: await oauthLoginServices(this.ctx), adldap: await ldapLoginServices(this.ctx), saml: [],
        allow_open_registration: openReg,
        open_reg_email_service_id: openRegEmail,
        allow_forever_sessions: cfg.allowForeverSessions,
        login_attribute: cfg.loginAttribute,
      },
      apps: [],
    };
    if (session.isAuthenticated) {
      const sys = await db('system_config').first().catch(() => null);
      const apps = (await db('app').where('is_active', 1).orderBy('id')) as Row[];
      const allowed = session.isSysAdmin ? apps : apps.filter((a) => a.role_id != null || Number(a.id) === session.appId);
      const mctx = platform.modelContext(this.ctx);
      out.apps = await Promise.all(allowed.map(async (a) => ({
        id: a.id, name: a.name, description: a.description,
        url: (await appModel.format(a, mctx)).launch_url,
        is_default: sys?.default_app_id != null && Number(sys.default_app_id) === Number(a.id),
        allow_fullscreen_toggle: toBool(a.allow_fullscreen_toggle), requires_fullscreen: toBool(a.requires_fullscreen),
        toggle_location: a.toggle_location,
      })));
    }
    if (session.isSysAdmin) {
      out.platform = {
        version: cfg.version, name: 'OpenFactory', is_hosted: false, license: 'OPEN SOURCE',
        db_driver: cfg.db.client, cache_driver: 'memory', node_version: process.version, base_url: baseUrl,
      };
    }
    return out;
  }
}

/** system/cache: limpia la caché global o la de un servicio. */
export class CacheResource extends BaseRestResource {
  protected async handleGET(): Promise<unknown> {
    const rows = (await this.ctx.db('service').select('name').orderBy('id')) as Row[];
    if (this.request.paramBool(ApiOptions.AS_LIST)) return { [WRAPPER]: rows.map((r) => r.name) };
    return { [WRAPPER]: rows.map((r) => filterFields({ name: r.name }, this.request.param(ApiOptions.FIELDS))) };
  }

  protected async handleDELETE(): Promise<unknown> {
    if (this.id) {
      const exists = await this.ctx.db('service').where('name', this.id).first();
      if (!exists) throw new NotFoundException(`Could not find a service for ${this.id}`);
      this.ctx.platform.services.purge(this.id);
    } else {
      this.ctx.platform.services.purge();
    }
    return { success: true };
  }
}

/** system/import y system/package: llegan en una fase posterior. */
export class NotYetResource extends BaseRestResource {
  protected async processRequest(): Promise<unknown> {
    throw new NotImplementedException(`The '${this.entry.name}' resource is not available yet in OpenFactory.`);
  }
}

export { ServiceTypeGroups };
