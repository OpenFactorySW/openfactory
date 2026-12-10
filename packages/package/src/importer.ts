import {
  BadRequestException, ForbiddenException, runKeepingIds, syncSequences, InternalServerErrorException, RestException, UnauthorizedException, type HandlerContext, type Row,
} from '@openfactory/core';
import { getFileService } from '@openfactory/file';
import { call, exceptionFromResponse, unwrap } from './calls.ts';
import { checkPermission } from './exporter.ts';
import { md5, type Package } from './pkg.ts';

type Log = Record<string, string[]>;

/** Qué hacer si se piden ids conservados y un id del paquete ya lo usa otro registro en el destino. */
export type IdConflictMode = 'abort' | 'renumber' | 'overwrite';

export interface ImportOptions { overwrite?: boolean; keepIds?: boolean; onIdConflict?: IdConflictMode }

/** Recursos del sistema cuyo id se conserva: archivo del paquete, tabla y campo que identifica al registro. */
const KEEP_ID_RESOURCES: { file: string; table: string; key: string }[] = [
  { file: 'system/role.json', table: 'role', key: 'name' },
  { file: 'system/service.json', table: 'service', key: 'name' },
  { file: 'system/app.json', table: 'app', key: 'name' },
  { file: 'system/user.json', table: 'user', key: 'email' },
  { file: 'system/admin.json', table: 'user', key: 'email' },
  { file: 'system/email_template.json', table: 'email_template', key: 'name' },
  { file: 'system/lookup.json', table: 'lookup', key: 'name' },
  { file: 'system/cors.json', table: 'cors_config', key: 'path' },
];

/** Importer de df-core: crea los recursos de un paquete en orden y registra lo que salta. */
export class Importer {
  private log: Log = {};
  private overwrote = false;
  private overwriteExisting: boolean;
  private keepIds: boolean;
  private onIdConflict: IdConflictMode;
  /** Registros (por objeto) a los que se les quitó el id por choque, en modo 'renumber'. */
  private renumbered = new Set<Row>();
  /** Registros del paquete que reemplazan al registro del destino que ocupa su id, en modo 'overwrite'. */
  private overwriteIds = new Map<Row, number>();
  private zipCache = new Map<string, Row[]>();

  constructor(private ctx: HandlerContext, private pkg: Package, opts: boolean | ImportOptions = false) {
    const o = typeof opts === 'boolean' ? { overwrite: opts } : opts;
    this.overwriteExisting = !!o.overwrite;
    this.keepIds = !!o.keepIds;
    this.onIdConflict = o.onIdConflict ?? 'abort';
  }

  getLog(): Log { return this.log; }

  /**
   * DreamFactory lo corre dentro de una transacción de la BD de sistema; aquí cada paso usa sus
   * propias peticiones internas, así que un error a mitad deja creado lo anterior (se informa en el error).
   */
  async import(): Promise<boolean> {
    if (!this.keepIds) return this.importAll();
    await this.checkIdConflicts();
    try {
      return await runKeepingIds([...new Set(KEEP_ID_RESOURCES.map((r) => r.table))], () => this.importAll());
    } finally {
      // Aunque falle a mitad: lo creado con id explícito no debe dejar la secuencia atrás.
      await syncSequences(this.ctx.db, KEEP_ID_RESOURCES.map((r) => r.table).filter((t, i, a) => a.indexOf(t) === i))
        .catch((e) => this.add('warning', `Could not update the id sequences. ${(e as Error).message}`));
    }
  }

  /**
   * Conservar ids: antes de escribir nada, revisa que cada id del paquete esté libre en el destino o sea del
   * mismo registro (mismo nombre o correo). Un registro que ya existe con otro id se deja como está y se avisa.
   */
  private async checkIdConflicts(): Promise<void> {
    const conflicts: { resource: string; name: string; id: number; used_by: string }[] = [];
    for (const { file, table, key } of KEEP_ID_RESOURCES) {
      const api = file.replace(/\.json$/, '');
      for (const rec of this.zipList(file)) {
        const id = Number(rec.id);
        if (!Number.isInteger(id) || id <= 0 || rec[key] === undefined || rec[key] === null) continue;
        const same = (await this.ctx.db(table).select('id').where(key, rec[key] as string).first()) as Row | undefined;
        if (same) {
          if (Number(same.id) !== id) this.add('warning', `${api} with ${key} ${rec[key]} already exists with id ${same.id}; the package has id ${id}. The existing id is kept.`);
          continue;
        }
        const other = (await this.ctx.db(table).select(table === 'user' ? ['id', key, 'is_sys_admin'] : ['id', key]).where('id', id).first()) as Row | undefined;
        if (!other) continue;
        const msg = `${api} '${rec[key]}' has id ${id}, already used by '${other[key]}'`;
        // Un usuario no puede pisar a un administrador ni al revés: son recursos distintos de la API.
        const crossType = table === 'user' && !!Number(other.is_sys_admin ?? 0) !== (api === 'system/admin');
        if (this.onIdConflict === 'overwrite' && !crossType) {
          this.overwriteIds.set(rec, id);
          this.add('notice', `${msg}. It was overwritten with the package record.`);
        } else if (this.onIdConflict === 'renumber') {
          this.renumbered.add(rec);
          this.add('warning', `${msg}. It was imported with a new id.`);
        } else conflicts.push({ resource: api, name: String(rec[key]), id, used_by: String(other[key]) });
      }
    }
    if (conflicts.length) {
      const list = conflicts.map((c) => `${c.resource} '${c.name}' has id ${c.id}, already used by '${c.used_by}'`).join('; ');
      throw new BadRequestException(`Nothing was imported: some ids in the package are already in use. ${list}.`, { conflicts });
    }
  }

  /** Quita el id salvo que se conserven ids y el registro no haya tenido que renumerarse. */
  private dropId(original: Row, copy: Row): Row {
    if (!this.keepIds || this.renumbered.has(original)) delete copy.id;
    return copy;
  }

  /**
   * Crea los registros nuevos con POST y, en modo 'overwrite', reemplaza con PATCH los que ocupan su id. Al
   * reemplazar un rol o un usuario se quitan sus accesos/roles por app anteriores: quedan los del paquete.
   */
  private async createOrOverwrite(service: string, resource: string, originals: Row[], payload: Row[], params: Row = {}): Promise<void> {
    const fresh: Row[] = [];
    for (let i = 0; i < payload.length; i++) {
      const id = this.overwriteIds.get(originals[i]);
      if (id === undefined) { fresh.push(payload[i]); continue; }
      const body: Row = { ...payload[i] };
      delete body.id;
      if (resource === 'user' || resource === 'admin') delete body.password;
      if (resource === 'role') await this.ctx.db('role_service_access').where('role_id', id).delete();
      if (resource === 'user' || resource === 'admin') await this.ctx.db('user_to_app_to_role').where('user_id', id).delete();
      await this.patch(service, `${resource}/${id}`, body);
      this.overwrote = true;
    }
    if (fresh.length) await this.post(service, resource, { resource: fresh }, params);
  }

  private async importAll(): Promise<boolean> {
    let imported = (await this.insertRole()) || false;
    imported = (await this.insertService()) || imported;
    imported = (await this.insertRoleServiceAccess()) || imported;
    imported = (await this.insertApp()) || imported;
    imported = (await this.insertUser()) || imported;
    imported = (await this.insertUserAppRole()) || imported;
    imported = (await this.insertOtherResource()) || imported;
    imported = (await this.insertEventScripts()) || imported;
    imported = (await this.storeFiles()) || imported;
    imported = this.overwrote || imported;
    return imported;
  }

  private add(level: string, msg: string): void {
    (this.log[level] ??= []).push(msg);
    if (level === 'error' || level === 'warning') console.warn(msg);
  }

  private zipList(file: string): Row[] {
    const hit = this.zipCache.get(file);
    if (hit) return hit;
    const d = this.pkg.getResourceFromZip(file);
    const list = Array.isArray(d) ? (d as Row[]) : d && typeof d === 'object' ? Object.values(d as Row) as Row[] : [];
    this.zipCache.set(file, list);
    return list;
  }

  private async post(service: string, resource: string, payload: unknown, params: Row = {}): Promise<void> {
    const res = await call(this.ctx, 'POST', service, resource, params, payload, true);
    if (res.status >= 300) throw exceptionFromResponse(res);
  }

  private async patch(service: string, resource: string, payload: unknown): Promise<void> {
    const res = await call(this.ctx, 'PATCH', service, resource, {}, payload, true);
    if (res.status >= 300) throw exceptionFromResponse(res);
  }

  private async insertRole(): Promise<boolean> {
    const roles = await this.cleanDuplicates(this.zipList('system/role.json'), 'system', 'role');
    if (!roles.length) return false;
    try {
      const payload = roles.map((r) => { const x = this.dropId(r, this.fixCommonFields({ ...r }, false)); delete x.role_service_access_by_role_id; return x; });
      await this.createOrOverwrite('system', 'role', roles, payload);
      return true;
    } catch (e) { return this.throwExceptions(e, 'Failed to insert roles'); }
  }

  private async insertUser(): Promise<boolean> {
    const users = await this.cleanDuplicates(this.zipList('system/user.json'), 'system', 'user');
    if (!users.length) return false;
    try {
      const payload = users.map((u) => { const x = this.dropId(u, this.fixCommonFields({ ...u }, false)); delete x.user_to_app_to_role_by_user_id; return x; });
      await this.createOrOverwrite('system', 'user', users, payload);
      await this.updateUserPassword(payload);
      return true;
    } catch (e) { return this.throwExceptions(e, 'Failed to insert users'); }
  }

  /** updatePasswordHash: guarda el hash tal cual viene en el paquete. */
  private async updateUserPassword(users: Row[]): Promise<void> {
    for (const u of users) {
      if (u.password !== undefined && u.password !== null) {
        await this.ctx.db('user').where('email', String(u.email)).update({ password: u.password });
      }
    }
  }

  private async insertUserAppRole(): Promise<boolean> {
    const inZip = this.zipList('system/user.json');
    let imported = false;
    try {
      for (const uiz of inZip) {
        const uar = (uiz.user_to_app_to_role_by_user_id ?? []) as Row[];
        const user = (await this.ctx.db('user').where('email', String(uiz.email)).first()) as Row | undefined;
        if (user && uar.length) {
          const cleaned: Row[] = [];
          for (const r0 of uar) {
            const originId = r0.id;
            const r = this.fixCommonFields({ ...r0 });
            const newRoleId = await this.getNewRoleId(r.role_id);
            const newAppId = await this.getNewAppId(r.app_id);
            if (!newRoleId && r.role_id) {
              this.add('warning', `Skipping relation user_to_app_to_role_by_user_id with id ${originId} for user ${uiz.email}. Role not found for id ${r.role_id}`);
              continue;
            }
            if (!newAppId && r.app_id) {
              this.add('warning', `Skipping relation user_to_app_to_role_by_user_id with id ${originId} for user ${uiz.email}. App not found for id ${r.app_id}`);
              continue;
            }
            Object.assign(r, { role_id: newRoleId, app_id: newAppId, user_id: Number(user.id) });
            const dup = await this.ctx.db('user_to_app_to_role').where({ user_id: r.user_id, role_id: r.role_id ?? null, app_id: r.app_id ?? null }).first();
            if (dup) { this.add('notice', `Skipping duplicate user_to_app_to_role relation with id ${originId}.`); continue; }
            cleaned.push(r);
          }
          if (cleaned.length) {
            await this.patch('system', `user/${user.id}`, { user_to_app_to_role_by_user_id: cleaned });
            imported = true;
          }
        } else if (uar.length && !user) {
          this.add('warning', `Skipping all user_to_app_to_role_by_user_id relations for user ${uiz.email} No imported/existing user found.`);
        } else {
          this.add('notice', `No user_to_app_to_role_by_user_id relation for user ${uiz.email}`);
        }
      }
    } catch (e) { return this.throwExceptions(e, 'Failed to insert user_to_app_to_role_by_user_id relation for users'); }
    return imported;
  }

  private async insertService(): Promise<boolean> {
    const services = await this.cleanDuplicates(this.zipList('system/service.json'), 'system', 'service');
    if (!services.length) return false;
    try {
      const payload: Row[] = [];
      for (const s0 of services) {
        const s: Row = this.dropId(s0, { ...s0 });
        delete s.last_modified_by_id;
        s.created_by_id = this.ctx.session.user?.id ?? null;
        const cfg = s.config as Row | undefined;
        const oldRole = cfg?.default_role;
        if (oldRole) {
          const newRole = await this.getNewRoleId(oldRole);
          if (newRole) s.config = { ...cfg, default_role: newRole };
          else {
            this.add('warning', `Skipping config for service ${s.name}. Default role not found by role id ${oldRole}`);
            delete s.config;
          }
        }
        if (s.doc) { s.service_doc_by_service_id = s.doc; delete s.doc; }
        payload.push(s);
      }
      await this.createOrOverwrite('system', 'service', services, payload);
      return true;
    } catch (e) { return this.throwExceptions(e, 'Failed to insert services'); }
  }

  private async insertRoleServiceAccess(): Promise<boolean> {
    let imported = false;
    try {
      for (const riz of this.zipList('system/role.json')) {
        const rsa = (riz.role_service_access_by_role_id ?? []) as Row[];
        const role = (await this.ctx.db('role').where('name', String(riz.name)).first()) as Row | undefined;
        if (role && rsa.length) {
          const cleaned: Row[] = [];
          for (const r0 of rsa) {
            const originId = r0.id;
            const r = this.fixCommonFields({ ...r0 });
            const newServiceId = await this.getNewServiceId(r.service_id);
            if (!newServiceId && r.service_id) {
              this.add('warning', `Skipping relation role_service_access_by_role_id with id ${originId} for Role ${riz.name}. Service not found for ${r.service_id}`);
              continue;
            }
            r.service_id = newServiceId;
            r.role_id = Number(role.id);
            const q = this.ctx.db('role_service_access').where({ role_id: r.role_id, verb_mask: Number(r.verb_mask), requestor_mask: Number(r.requestor_mask) });
            if (r.service_id === null || r.service_id === undefined) q.whereNull('service_id'); else q.where('service_id', Number(r.service_id));
            if (r.component === null || r.component === undefined) q.whereNull('component'); else q.where('component', String(r.component));
            if (await q.first()) { this.add('notice', `Skipping duplicate role_service_access relation with id ${originId}.`); continue; }
            cleaned.push(r);
          }
          if (cleaned.length) {
            await this.patch('system', `role/${role.id}`, { role_service_access_by_role_id: cleaned });
            imported = true;
          }
        } else if (rsa.length && !role) {
          this.add('warning', `Skipping all Role Service Access for ${riz.name} No imported role found.`);
        } else {
          this.add('notice', `No Role Service Access for role ${riz.name}`);
        }
      }
    } catch (e) { return this.throwExceptions(e, 'Failed to insert role service access records for roles'); }
    return imported;
  }

  private async insertApp(): Promise<boolean> {
    const apps = await this.cleanDuplicates(this.zipList('system/app.json'), 'system', 'app');
    if (!apps.length) return false;
    try {
      const payload: Row[] = [];
      for (const a0 of apps) {
        const a = this.unsetImportedRelations(this.dropId(a0, this.fixCommonFields({ ...a0 }, false)));
        const newStorage = await this.getNewServiceId(a.storage_service_id);
        const newRole = await this.getNewRoleId(a.role_id);
        if (!newStorage && a.storage_service_id) this.add('warning', `Skipping storage_service_id for app ${a.name}. Service not found for ${a.storage_service_id}`);
        if (!newRole && a.role_id) this.add('warning', `Skipping role_id for app ${a.name}. Role not found for ${a.role_id}`);
        if (a.api_key && (await this.ctx.db('app').where('api_key', String(a.api_key)).first())) {
          this.add('notice', `Duplicate API Key found for app ${a.name}. Regenerating API Key.`);
        }
        a.storage_service_id = newStorage;
        a.role_id = newRole;
        payload.push(a);
      }
      await this.createOrOverwrite('system', 'app', apps, payload);
      return true;
    } catch (e) { return this.throwExceptions(e, 'Failed to insert apps'); }
  }

  private async insertOtherResource(): Promise<boolean> {
    let imported = false;
    for (const [service, resources] of Object.entries(this.pkg.nonStorageItems)) {
      if (!resources || typeof resources !== 'object' || Array.isArray(resources)) continue;
      for (const name of Object.keys(resources as Row)) {
        try {
          const api = `${service}/${name}`;
          if (['system/app', 'system/role', 'system/service', 'system/event_script', 'system/user'].includes(api)) continue;
          if (name === '_table') imported = await this.insertDbTableResources(service);
          else if (name === '_proc' || name === '_func') this.add('warning', `Skipping resource ${name}. Not supported.`);
          else imported = await this.insertGenericResources(service, name);
        } catch (e) {
          if (e instanceof UnauthorizedException || (e instanceof RestException && e.statusCode === 401)) {
            this.add('error', `Failed to insert resources for ${service}/${name}. ${(e as Error).message}`);
          } else throw e;
        }
      }
    }
    return imported;
  }

  private async insertDbTableResources(service: string): Promise<boolean> {
    const data = this.zipList(`${service}/_table.json`);
    if (!data.length) return false;
    for (const table of data) {
      const resource = `_table/${table.name}`;
      const records = await this.cleanDuplicates((table.record ?? []) as Row[], service, resource);
      if (!records.length) continue;
      try {
        const payload = records.map((r) => this.unsetImportedRelations(this.fixCommonFields({ ...r }, false)));
        await this.post(service, resource, { resource: payload }, { continue: true });
      } catch (e) { this.throwExceptions(e, `Failed to insert ${service}/${resource}`); }
    }
    return true;
  }

  private async insertEventScripts(): Promise<boolean> {
    let data = this.zipList('system/event_script.json');
    if (!data.length) data = this.zipList('system/event.json');
    const scripts = await this.cleanDuplicates(data, 'system', 'event_script');
    if (!scripts.length) return false;
    try {
      for (const s of scripts) {
        const name = String(s.name);
        await this.post('system', `event_script/${name}`, this.fixCommonFields({ ...s }));
      }
      return true;
    } catch (e) { return this.throwExceptions(e, 'Failed to insert event_script'); }
  }

  private async insertGenericResources(service: string, resource: string): Promise<boolean> {
    const data = this.zipList(`${service}/${resource}.json`);
    const merged = await this.mergeSchemas(service, resource, data);
    const records = await this.cleanDuplicates(data, service, resource);
    if (!records.length) return merged;
    try {
      const payload = records.map((r) => this.unsetImportedRelations(this.dropId(r, this.fixCommonFields({ ...r }, false))));
      await this.createOrOverwrite(service, resource, records, payload, { continue: true });
      if (`${service}/${resource}` === 'system/admin') await this.updateUserPassword(records);
      return true;
    } catch (e) { return this.throwExceptions(e, `Failed to insert ${service}/${resource}`); }
  }

  /** Solo el servicio llamado "db": los esquemas se combinan con PATCH. */
  private async mergeSchemas(service: string, resource: string, data: Row[]): Promise<boolean> {
    if (`${service}/${resource}` !== 'db/_schema') return false;
    const res = await call(this.ctx, 'PATCH', service, resource, {}, { resource: data }, true);
    return res.status === 200;
  }

  private async storeFiles(): Promise<boolean> {
    let stored = false;
    for (const [service, raw] of Object.entries(this.pkg.storageItems)) {
      const resources = (typeof raw === 'string' ? raw.split(',') : Array.isArray(raw) ? raw : Object.values((raw ?? {}) as Row)) as unknown[];
      try {
        const fs = await getFileService(this.ctx, service);
        try {
          for (const r of resources) {
            const resource = String(r);
            try {
              checkPermission(this.ctx, 'POST', service, resource.replace(/^\/+|\/+$/g, ''));
              const file = this.pkg.entries.get(`${service}/${resource.replace(/^\/+/, '')}`);
              if (file && !resource.endsWith('/')) {
                const dest = resource.replace(/^\/+/, '');
                if (await fs.driver.fileExists(fs.container, dest)) throw new InternalServerErrorException(`File '${dest}' already exists.`);
                await fs.driver.writeFile(fs.container, dest, Buffer.from(file), true);
              } else {
                const zip = this.pkg.entries.get(`${service}/${resource.replace(/^\/+|\/+$/g, '')}/${md5(resource)}.zip`);
                if (zip) {
                  const dir = `${resource.replace(/\/+$/, '')}/`;
                  await fs.extractZip(dir, Buffer.from(zip), false, dir);
                }
              }
              stored = true;
            } catch (e) {
              const level = e instanceof ForbiddenException || (e instanceof RestException && e.statusCode === 403) ? 'error' : 'warning';
              this.add(level, `Skipping storage resource ${service}/${resource}. ${(e as Error).message}`);
            }
          }
        } finally { await fs.driver.close?.().catch(() => undefined); }
      } catch (e) {
        this.add('error', `Failed to store files for service ${service}. ${(e as Error).message}`);
      }
    }
    return stored;
  }

  private async getNewRoleId(oldId: unknown): Promise<number | null> {
    if (!oldId) return null;
    const role = this.zipList('system/role.json').find((r) => r.id === oldId);
    if (role?.name) {
      const n = (await this.ctx.db('role').select('id').where('name', String(role.name)).first()) as Row | undefined;
      if (n) return Number(n.id);
    }
    return null;
  }

  private async getNewAppId(oldId: unknown): Promise<number | null> {
    if (!oldId) return null;
    const app = this.zipList('system/app.json').find((a) => a.id === oldId);
    if (app?.name) {
      const n = (await this.ctx.db('app').select('id').where('name', String(app.name)).first()) as Row | undefined;
      if (n) return Number(n.id);
    } else {
      const ex = (await this.ctx.db('app').select('name').where('id', Number(oldId)).first()) as Row | undefined;
      if (ex && ['admin', 'api_docs', 'file_manager'].includes(String(ex.name))) return Number(oldId);
    }
    return null;
  }

  private async getNewServiceId(oldId: unknown): Promise<number | null> {
    if (!oldId) return null;
    const svc = this.zipList('system/service.json').find((s) => s.id === oldId);
    if (svc?.name) {
      const id = await this.ctx.platform.services.getServiceIdByName(String(svc.name));
      if (id) return Number(id);
    } else {
      const name = await this.ctx.platform.services.getServiceNameById(Number(oldId));
      if (name && ['system', 'api_docs', 'files', 'db', 'email', 'user'].includes(name)) return Number(oldId);
    }
    return null;
  }

  private fixCommonFields(r: Row, unsetId = true): Row {
    if (unsetId) delete r.id;
    if ('last_modified_by_id' in r && r.last_modified_by_id !== null) delete r.last_modified_by_id;
    if ('created_by_id' in r && r.created_by_id !== null) r.created_by_id = this.ctx.session.user?.id ?? null;
    return r;
  }

  private unsetImportedRelations(r: Row): Row {
    for (const [k, v] of Object.entries(r)) {
      if (['role_by_', 'service_by_', 'role_service_access_by_', 'user_to_app_to_role_by_'].some((p) => k.includes(p))) {
        if (v === null || v === undefined || v === '' || v === false || v === 0 || Array.isArray(v) || typeof v === 'object') delete r[k];
      }
    }
    return r;
  }

  private async cleanDuplicates(data: Row[], service: string, resource: string): Promise<Row[]> {
    const cleaned: Row[] = [];
    if (!data?.length) return cleaned;
    const api = `${service}/${resource}`;
    const seg = resource.split('/');
    const key = api === 'system/admin' || api === 'system/user' ? 'email'
      : api === 'system/cors' ? 'path' : seg[0] === '_table' && seg[1] ? 'id' : 'name';
    for (const rec of data) {
      if (rec && rec[key] !== undefined && rec[key] !== null) {
        const value = rec[key];
        if (!(await this.isDuplicate(service, resource, value, key))) cleaned.push(rec);
        else if (this.overwriteExisting) {
          try {
            if (await this.patchExisting(service, resource, rec, key)) {
              this.overwrote = true;
              this.add('notice', `Overwrote duplicate found for ${api} with ${key} ${value}`);
            }
          } catch (e) {
            if (e instanceof RestException) {
              this.throwExceptions(e, `An unexpected error occurred. Could not overwrite an existing ${api} resource with ${key} ${value}. It could be due to your existing resource being exactly same as your overwriting resource. Try deleting your existing resource and re-import.`);
            }
            throw e;
          }
        } else {
          this.add('notice', `Ignored duplicate found for ${api} with ${key} ${value}`);
        }
      } else {
        cleaned.push(rec);
        this.add('warning', `Skipped duplicate check for ${api} by key/field ${key}. Key/Field is not set`);
      }
    }
    return cleaned;
  }

  private async patchExisting(service: string, resource: string, record: Row, key: string): Promise<boolean> {
    const api = `${service}/${resource}`;
    const value = record[key];
    if (['system/event_script', 'system/custom', 'user/custom'].includes(api) || resource === '_schema') {
      const res = await call(this.ctx, 'PATCH', service, `${resource}/${value}`, {}, record, true);
      if (res.status === 404) throw new InternalServerErrorException(`Could not find existing resource to PATCH for ${service}/${resource}/${value}`);
      if (res.status >= 300) throw exceptionFromResponse(res);
      return true;
    }
    const res = await call(this.ctx, 'GET', service, resource, { filter: `${key}='${value}'` }, undefined, true);
    if (res.status === 404) throw new InternalServerErrorException(`Could not find existing resource for ${service}/${resource} using ${key} = ${value}`);
    if (res.status >= 300) throw exceptionFromResponse(res);
    const existing = ((unwrap(res.content) as Row[]) ?? [])[0];
    const existingId = existing?.id;
    if (!existingId) throw new InternalServerErrorException(`Could not get ID for ${service}/${resource} resource using ID field id`);
    const payload: Row = { ...record };
    delete payload.id;
    if (api === 'system/admin' || api === 'system/user') delete payload.password;
    const r2 = await call(this.ctx, 'PATCH', service, `${resource}/${existingId}`, {}, payload, true);
    if (r2.status === 404) throw new InternalServerErrorException(`Could not find existing resource to PATCH for ${service}/${resource}/${existingId}`);
    if (r2.status >= 300) throw exceptionFromResponse(r2);
    if (api === 'system/admin' || api === 'system/user') await this.updateUserPassword([record]);
    return true;
  }

  private async isDuplicate(service: string, resource: string, value: unknown, key: string): Promise<boolean> {
    const api = `${service}/${resource}`;
    if (api === 'system/role' || api === 'system/service' || api === 'system/app') {
      return !!(await this.ctx.db(resource).where(key, value as string).first());
    }
    const single = ['system/event_script', 'system/custom', 'user/custom'].includes(api) || resource === '_schema';
    const res = single
      ? await call(this.ctx, 'GET', service, `${resource}/${value}`, {}, undefined, true)
      : await call(this.ctx, 'GET', service, resource, { filter: `${key} = ${value}` }, undefined, true);
    if (res.status === 404) return false;
    if (res.status >= 300) throw exceptionFromResponse(res);
    let r: unknown = res.content;
    if (typeof r === 'string') r = { value: r };
    r = unwrap(r);
    return Array.isArray(r) ? r.length > 0 : !!r && typeof r === 'object' && Object.keys(r).length > 0;
  }

  /** throwExceptions: mensaje genérico + detalle; 403 se mantiene, lo demás es 500. */
  private throwExceptions(e: unknown, generic: string): never {
    let msg = `${generic.trim().replace(/\.+$/, '')}. `;
    const err = e as RestException;
    msg += err.message ?? String(e);
    if (err instanceof RestException && err.context) {
      msg += `\nContext: ${typeof err.context === 'object' ? printR(err.context) : String(err.context)}`;
    }
    if (err instanceof RestException && (err.code === 403 || err.statusCode === 403)) throw new ForbiddenException(msg);
    throw new InternalServerErrorException(msg);
  }
}

/** print_r de PHP para arreglos (el contexto de un error en el mensaje). */
export function printR(v: unknown, indent = ''): string {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'object') return v === true ? '1' : v === false ? '' : String(v);
  const inner = indent + '    ';
  let out = 'Array\n' + indent + '(\n';
  for (const [k, x] of Object.entries(v as Row)) {
    out += `${inner}[${k}] => ${typeof x === 'object' && x !== null ? printR(x, inner + '    ') + '\n' : printR(x) + '\n'}`;
  }
  return out + indent + ')\n';
}
