import {
  BadRequestException, ForbiddenException, InternalServerErrorException, NotFoundException, NotImplementedException,
  RestException, ServiceTypeGroups, VerbsMask, verbToMask, type HandlerContext, type Row,
} from '@openfactory/core';
import { getFileService } from '@openfactory/file';
import { call, exceptionFromResponse, isAssoc, unwrap } from './calls.ts';
import { md5, type Package } from './pkg.ts';

const DEFAULT_STORAGE = 'files';
const DEFAULT_STORAGE_FOLDER = '__EXPORTS';
export const REACHABLE_FLAG = 'reachable';

/** Relaciones que siempre viajan con el recurso (en DF también role_adldap_by_role_id si hay LDAP). */
const DEFAULT_RELATION: Record<string, string[]> = {
  'system/role': ['role_service_access_by_role_id'],
  'system/user': ['user_to_app_to_role_by_user_id'],
};

type Data = Record<string, Record<string, Row[]>>;

/** Session::checkServicePermission. */
export function checkPermission(ctx: HandlerContext, verb: string, service: string, component: string | null, throwOnFail = true): boolean {
  if (ctx.session.getServicePermissions(service, component) & verbToMask(verb)) return true;
  if (!throwOnFail) return false;
  let msg = `${verb.toUpperCase()} access to `;
  if (component) msg += `component '${component}' of `;
  throw new ForbiddenException(`${msg}service '${service}' is not allowed by this user's role.`);
}

/** Session::allowsServiceAccess: el rol tiene algún acceso al servicio. */
function allowsServiceAccess(ctx: HandlerContext, service: string): boolean {
  const s = ctx.session;
  if (s.isSysAdmin) return true;
  if (!s.role || !s.role.is_active) return false;
  return (s.role.services ?? []).some((i) => (s.requestor & (i.requestor_mask ?? 1)) &&
    (!i.service || String(i.service).toLowerCase() === service.toLowerCase()));
}

/** Exporter de df-core: arma el manifiesto disponible y exporta paquetes. */
export class Exporter {
  private data: Data = {};
  private storageService = DEFAULT_STORAGE;
  private storageFolder = DEFAULT_STORAGE_FOLDER;

  constructor(private ctx: HandlerContext, private pkg: Package) {}

  private async init(): Promise<void> {
    this.storageService = (await this.pkg.getExportStorageService(DEFAULT_STORAGE)) ?? DEFAULT_STORAGE;
    this.storageFolder = this.pkg.getExportStorageFolder(DEFAULT_STORAGE_FOLDER);
  }

  async export(): Promise<string> {
    await this.init();
    checkPermission(this.ctx, 'POST', this.storageService, this.storageFolder.replace(/^\/+|\/+$/g, ''));
    await this.gatherData();
    this.pkg.entries.clear();
    this.pkg.zipJson('package.json', this.generateManifest());
    for (const [service, resources] of Object.entries(this.data)) {
      for (const [name, records] of Object.entries(resources)) this.pkg.zipJson(`${service}/${name}.json`, records);
    }
    await this.addStorageFiles();
    return this.pkg.saveZipFile(this.storageService, this.storageFolder, this.ctx.baseUrl ? new URL(this.ctx.baseUrl).origin : '');
  }

  async isPublic(): Promise<boolean> {
    const fs = await getFileService(this.ctx, this.storageService).catch(() => null);
    const paths = (fs?.info.config.public_path ?? []) as unknown;
    if (Array.isArray(paths)) {
      for (const pp of paths) if (this.storageFolder.replace(/^\/+|\/+$/g, '') === String(pp).replace(/^\/+|\/+$/g, '')) return true;
    }
    return false;
  }

  /** getManifestOnly: todo lo que el usuario puede exportar. */
  async getManifestOnly(systemOnly: boolean, fullTree: boolean): Promise<Row> {
    const d: Record<string, Row[]> = {};
    d.role = await this.getAllResources('system', 'role', { fields: 'id,name' });
    d.service = await this.getAllResources('system', 'service', { fields: 'id,name' }, false);
    const allServices = d.service;
    d.app = await this.getAllResources('system', 'app', { fields: 'id,name' });
    d.user = await this.getAllResources('system', 'user', { fields: 'id,email,username,first_name,last_name' });
    d.admin = await this.getAllResources('system', 'admin', { fields: 'id,email,username,first_name,last_name' });
    d.custom = await this.getAllResources('system', 'custom');
    d.cors = await this.getAllResources('system', 'cors', { fields: 'id,path' });
    d.email_template = await this.getAllResources('system', 'email_template', { fields: 'id,name' });
    d.event_script = await this.getAllResources('system', 'event_script', { fields: 'name' });
    d.lookup = await this.getAllResources('system', 'lookup', { fields: 'id,name' });
    this.data = { system: d };

    const manifest = this.pkg.getManifestHeader();
    const svc: Row = {};
    const sys: Row = {};
    for (const [name, records] of Object.entries(d)) {
      for (const r of records) {
        let v: unknown;
        if (name === 'user' || name === 'admin') v = { username: r.username ?? null, email: r.email ?? null, first_name: r.first_name ?? null, last_name: r.last_name ?? null };
        else if (name === 'cors') v = r.id ?? null;
        else v = r.name ?? null;
        ((sys[name] ??= []) as unknown[]).push(v);
      }
    }
    if (Object.keys(sys).length) svc.system = sys;
    if (!checkPermission(this.ctx, 'GET', 'system', 'service', false)) {
      delete sys.service;
      if (!Object.keys(sys).length) delete svc.system;
    }
    if (!systemOnly) await this.getAllowedServiceResources(svc, allServices, fullTree);
    if (Object.keys(svc).length) manifest.service = svc;
    return manifest;
  }

  private async getAllowedServiceResources(svc: Row, all: Row[], fullTree: boolean): Promise<void> {
    for (const s of all) {
      const name = String(s.name);
      if (!allowsServiceAccess(this.ctx, name)) continue;
      try {
        const row = (await this.ctx.db('service').select('type', 'is_active').where('name', name).first()) as Row | undefined;
        if (!row) continue;
        if (!row.is_active || row.is_active === '0' || row.is_active === 'f') continue;
        const group = this.ctx.platform.services.getServiceType(String(row.type))?.group;
        if (!group) throw new NotFoundException(`Could not find a service type for ${row.type}`);
        if (group === ServiceTypeGroups.FILE) await this.getAllowedStoragePaths(svc, name, Number(s.id), fullTree);
        else if (group === ServiceTypeGroups.DATABASE) await this.getAllowedDatabaseResources(svc, name);
      } catch (e) {
        ((svc[name] ??= {}) as Row)[REACHABLE_FLAG] = false;
        console.warn(`Failed to include service:${name} in manifest due to error:${(e as Error).message}`);
      }
    }
  }

  private async getAllowedDatabaseResources(svc: Row, name: string): Promise<void> {
    const out: Row = { [REACHABLE_FLAG]: true };
    svc[name] = out;
    const result = await this.getAllResources(name, '_schema', { as_list: true }, false);
    if (this.ctx.session.isSysAdmin) {
      out._schema = result;
      out._table = result;
    } else {
      out._schema = result.length ? result : [];
      const tables = await this.getAllResources(name, '_table', { as_list: true }, false);
      out._table = tables.length ? tables : [];
    }
  }

  private async getAllowedStoragePaths(svc: Row, name: string, serviceId: number, fullTree: boolean): Promise<void> {
    if (this.ctx.session.isSysAdmin) {
      svc[name] = await this.getAllResources(name, '', { as_list: true, full_tree: fullTree }, false);
      return;
    }
    const list: unknown[] = [];
    svc[name] = list;
    const rows = (await this.ctx.db('role_service_access').select('component', 'verb_mask')
      .where({ role_id: this.ctx.session.roleId ?? 0, service_id: serviceId, requestor_mask: this.ctx.session.requestor })) as Row[];
    for (const a of rows) {
      if (!(Number(a.verb_mask) & VerbsMask.GET)) continue;
      const allowed = String(a.component ?? '');
      if (allowed === '*') {
        svc[name] = await this.getAllResources(name, '', { as_list: true, full_tree: fullTree });
        break;
      }
      if (allowed.endsWith('*')) {
        const base = allowed.slice(0, -1);
        if (fullTree) list.push(...await this.getAllResources(name, base, { as_list: true, full_tree: fullTree }));
        else list.push(base);
      }
    }
  }

  private async getAllResources(service: string, resource: string, params: Row = {}, check = true): Promise<Row[]> {
    const r = await this.getResource(service, resource, params, check);
    return (isAssoc(r) ? [r] : r) as Row[];
  }

  private async addStorageFiles(): Promise<void> {
    for (const [service, raw] of Object.entries(this.pkg.storageItems)) {
      const resources: [string, unknown][] = typeof raw === 'string' ? raw.split(',').map((v, i) => [String(i), v])
        : Array.isArray(raw) ? raw.map((v, i) => [String(i), v]) : Object.entries((raw ?? {}) as Row);
      for (const [key, resource] of resources) {
        if (key === REACHABLE_FLAG && resource === false) continue;
        if (typeof resource !== 'string') continue;
        if (!checkPermission(this.ctx, 'GET', service, resource, false)) continue;
        const fs = await getFileService(this.ctx, service).catch(() => { throw new InternalServerErrorException(`Can not find storage service ${service}.`); });
        try {
          if (await fs.driver.folderExists(fs.container, resource.replace(/\/*$/, '/'))) {
            const zip = await fs.folderAsZip(resource.replace(/\/*$/, '/'));
            this.pkg.zipContent(`${service}/${resource.replace(/\/+$/, '')}/${md5(resource)}.zip`, zip);
          } else if (await fs.driver.fileExists(fs.container, resource)) {
            this.pkg.zipContent(`${service}/${resource}`, await fs.driver.getFileContent(fs.container, resource));
          }
        } finally { await fs.driver.close?.().catch(() => undefined); }
      }
    }
  }

  private generateManifest(): Row {
    const manifest = this.pkg.getManifestHeader();
    const out: Row = {};
    for (const [service, resources] of Object.entries(this.pkg.getServices())) {
      const svc: Row = {};
      const entries: [string, unknown][] = Array.isArray(resources) ? resources.map((v, i) => [String(i), v])
        : resources && typeof resources === 'object' ? Object.entries(resources as Row) : [];
      const isList = Array.isArray(resources);
      const listOut: unknown[] = [];
      for (const [name, details] of entries) {
        const records = this.data[service]?.[name];
        if (records) {
          svc[name] = records.map((r, i) => {
            const fb = r.id ?? (Array.isArray(details) ? details[i] : isAssoc(details) ? (details as Row)[i] : undefined) ?? [];
            return `${service}/${name}` === 'system/user' || `${service}/${name}` === 'system/admin' ? (r.email ?? fb) : (r.name ?? fb);
          });
        } else if (isList) listOut.push(details);
        else svc[name] = details;
      }
      out[service] = isList ? listOut : svc;
    }
    manifest.service = out;
    return manifest;
  }

  private async gatherData(): Promise<void> {
    try {
      for (const [service, resources] of Object.entries(this.pkg.nonStorageItems)) {
        if (!resources || typeof resources !== 'object' || Array.isArray(resources)) continue;
        for (const [name, details] of Object.entries(resources as Row)) {
          if (name === REACHABLE_FLAG) continue;
          (this.data[service] ??= {})[name] = await this.gatherResource(service, name, details);
        }
      }
    } catch (e) {
      if (e instanceof NotFoundException || e instanceof BadRequestException || e instanceof NotImplementedException) throw e;
      if (e instanceof RestException && [400, 404, 501].includes(e.statusCode)) throw e;
      throw new InternalServerErrorException(`Failed to export resources. ${(e as Error).message}`);
    }
  }

  private async gatherResource(service: string, resource: string, details: unknown): Promise<Row[]> {
    let exp: Row[] = [];
    const params: Row = {};
    if (isAssoc(details)) {
      if (resource.startsWith('_table')) throw new NotImplementedException(`Granular export for ${resource} resource is not supported.`);
      const { ids, filter, related } = details;
      if (ids !== undefined && ids !== null && ids !== '' && !(Array.isArray(ids) && !ids.length)) params.ids = Array.isArray(ids) ? ids.join(',') : ids;
      else if (filter) params.filter = filter;
      else throw new BadRequestException(`No resource ids or filter provided for ${service}/${resource}.`);
      if (related) params.related = Array.isArray(related) ? related.join(',') : related;
      this.setDefaultRelations(service, resource, params);
      const r = await this.getResource(service, resource, params);
      exp = (isAssoc(r) ? [r] : r) as Row[];
    } else {
      for (const id of (Array.isArray(details) ? details : details === null || details === undefined ? [] : [details])) {
        this.setDefaultRelations(service, resource, params);
        const path = this.getResourcePath(service, resource, id, params);
        const r = await this.getResource(service, path, params);
        if (!isAssoc(r)) exp.push(...(r as Row[])); else exp.push(r);
      }
    }
    return exp;
  }

  private getResourcePath(service: string, resource: string, id: unknown, params: Row): string {
    const api = `${service}/${resource}`;
    if (resource === '_proc' || resource === '_func') throw new NotImplementedException(`Exporting ${resource} resource is not supported.`);
    if (['_schema', '_table'].includes(resource) || ['system/event_script', 'system/custom', 'user/custom'].includes(api)) {
      if (typeof id === 'string') return `${resource}/${id}`;
      throw new BadRequestException(`Granular export not supported for resource ${resource}`);
    }
    if (typeof id === 'number' || (typeof id === 'string' && /^-?\d+(\.\d+)?$/.test(id))) return `${resource}/${id}`;
    if (typeof id === 'string') {
      params.filter = ['system/user', 'system/admin'].includes(api) ? `email="${id}"` : `name="${id}"`;
    } else if (isAssoc(id)) {
      if (id.id !== undefined && /^\d+$/.test(String(id.id))) return `${resource}/${id.id}`;
      if (id.email !== undefined) params.filter = `email="${id.email}"`;
      else if (id.name !== undefined) params.filter = `name="${id.name}"`;
    }
    return resource;
  }

  private setDefaultRelations(service: string, resource: string, params: Row): void {
    const rel = DEFAULT_RELATION[`${service}/${resource}`];
    if (!rel) return;
    if (params.related === undefined) params.related = rel.join(',');
    else for (const r of rel) if (!String(params.related).includes(r)) params.related = `${params.related},${r}`;
  }

  private async getResource(service: string, resource: string, params: Row = {}, check = true): Promise<unknown> {
    const res = await call(this.ctx, 'GET', service, resource, params, undefined, check);
    if (res.status >= 300) {
      const e = exceptionFromResponse(res);
      if (e.statusCode === 404) throw new NotFoundException(`Resource not found for ${service}/${resource}`);
      throw e;
    }
    let result: unknown = res.content;
    if (typeof result === 'string') result = { value: result };
    else result = unwrap(result);
    const seg = resource.split('/');
    const api = `${service}/${seg[0]}`;
    if (seg[1] !== undefined && ['system/custom', 'user/custom'].includes(api)) result = { name: seg[1], value: result };
    else if (seg[1] !== undefined && seg[0] === '_table') result = { name: seg[1], record: result };
    if (api === 'system/user' || api === 'system/admin') await this.setUserPassword(result);
    return result ?? [];
  }

  private async setUserPassword(users: unknown): Promise<void> {
    const list = (isAssoc(users) ? [users] : users) as Row[];
    if (!Array.isArray(list)) return;
    for (const u of list) {
      const row = (await this.ctx.db('user').select('password').where('id', Number(u.id)).first()) as Row | undefined;
      if (row) u.password = row.password ?? null;
    }
  }
}
