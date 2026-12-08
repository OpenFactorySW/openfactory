import { RequestorTypes, VerbsMask, verbToMask } from './enums.ts';
import { ForbiddenException } from './errors.ts';

export interface RoleAccess {
  service: string | null;
  component: string | null;
  verb_mask: number;
  requestor_mask: number;
  filters: unknown;
  filter_op: string;
}

export interface RoleInfo { id: number; name: string; is_active: boolean; services: RoleAccess[] }

export interface UserInfo {
  id: number;
  name: string;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string;
  is_sys_admin: boolean;
  last_login_date: string | null;
}

/**
 * Estado de la sesión de una petición (equivale a DreamFactory\Core\Utility\Session).
 * Se crea uno por petición; no hay estado compartido entre peticiones.
 */
export class SessionContext {
  apiKey: string | null = null;
  token: string | null = null;
  appId: number | null = null;
  user: UserInfo | null = null;
  role: RoleInfo | null = null;
  requestor: number = RequestorTypes.API;
  lookups: Record<string, string> = {};
  secretLookups: Record<string, string> = {};
  tokenError: { status: 401 | 403; message: string } | null = null;

  get isSysAdmin(): boolean { return !!this.user?.is_sys_admin; }
  get isAuthenticated(): boolean { return !!this.user; }
  get roleId(): number | null { return this.role?.id ?? null; }

  /** Máscara de verbos permitida para servicio/componente, misma precedencia que Session::getServicePermissions. */
  getServicePermissions(service: string, component: string | null = null, requestor = this.requestor): number {
    if (this.isSysAdmin) return VerbsMask.GET | VerbsMask.POST | VerbsMask.PUT | VerbsMask.PATCH | VerbsMask.DELETE;
    if (this.role && !this.role.is_active) return VerbsMask.NONE;
    const services = this.role?.services ?? [];
    let comp = (component ?? '').replace(/^\/+/, '');
    const ps = comp.indexOf('('), pe = comp.indexOf(')');
    if (ps !== -1 && pe !== -1) comp = comp.slice(0, ps) + comp.slice(pe + 1);

    let all = 0, allFound = false, svc = 0, svcFound = false, cmp = 0, cmpFound = false, exact = 0, exactFound = false;
    for (const info of services) {
      if (!(requestor & (info.requestor_mask ?? RequestorTypes.API))) continue;
      const tSvc = String(info.service ?? '');
      const tComp = String(info.component ?? '');
      const verbs = info.verb_mask;
      if (tSvc.toLowerCase() === service.toLowerCase()) {
        if (comp) {
          const star = tComp.indexOf('*');
          if (comp.toLowerCase() === tComp.toLowerCase()) { exact |= verbs; exactFound = true; }
          else if (star !== -1 && (comp + '/').slice(0, star).toLowerCase() + '*' === tComp.toLowerCase()) { cmp |= verbs; cmpFound = true; }
          else if (tComp === '*') { svc |= verbs; svcFound = true; }
          else {
            const ws = comp.indexOf('{'), we = comp.indexOf('}');
            if (ws !== -1 && we !== -1) {
              const re = new RegExp('^' + comp.slice(0, ws).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[a-zA-Z0-9_]{1,}$');
              if (re.test(tComp)) { cmp |= verbs; cmpFound = true; }
            }
          }
        } else if (!tComp) { exact |= verbs; exactFound = true; }
        else if (tComp === '*') { svc |= verbs; svcFound = true; }
      } else if (!tSvc && (tComp === '*' || (!tComp && !comp))) { all |= verbs; allFound = true; }
    }
    if (exactFound) return exact;
    if (cmpFound) return cmp;
    if (svcFound) return svc;
    if (allFound) return all;
    return VerbsMask.NONE;
  }

  checkServicePermission(action: string, service: string, component: string | null, isAccessException: () => boolean): void {
    const verb = verbToMask(action);
    if (verb & this.getServicePermissions(service, component)) return;
    if (isAccessException()) return;
    // ucfirst() sobre el verbo, que ya viene en mayúsculas: "GET access to ..."
    let msg = `${action.toUpperCase()} access to `;
    if (component) msg += `component '${component}' of `;
    msg += `service '${service}' is not allowed by this user's role.`;
    throw new ForbiddenException(msg);
  }

  /** Reemplaza {lookup} en un texto, como Session::replaceLookups. */
  replaceLookups(subject: string, usePrivate = false): string {
    if (!subject.includes('{')) return subject;
    return subject.replace(/\{\w+[(|\w.\-)]*\}/g, (target) => {
      const name = target.slice(1, -1);
      const v = this.lookupValue(name, usePrivate);
      return v === undefined ? target : v;
    });
  }

  lookupValue(name: string, usePrivate = false): string | undefined {
    if (name in this.lookups) return this.lookups[name];
    if (usePrivate && name in this.secretLookups) return this.secretLookups[name];
    const parts = name.split('.');
    if (parts[0] === 'session' || parts[0] === 'user') {
      const u = this.user as unknown as Record<string, unknown> | null;
      if (parts[1] === 'id' && parts[0] === 'user') return u?.id !== undefined ? String(u.id) : undefined;
      if (parts[0] === 'user' && u && parts[1] in u) return String(u[parts[1]] ?? '');
    }
    if (parts[0] === 'role' && this.role) return parts[1] === 'id' ? String(this.role.id) : parts[1] === 'name' ? this.role.name : undefined;
    if (parts[0] === 'app' && parts[1] === 'id' && this.appId) return String(this.appId);
    return undefined;
  }

  /** Datos públicos de sesión, como Session::getPublicInfo. */
  publicInfo(host: string): Record<string, unknown> {
    const u = this.user!;
    const out: Record<string, unknown> = {
      session_token: this.token,
      session_id: this.token,
      id: u.id,
      name: u.name,
      first_name: u.first_name,
      last_name: u.last_name,
      email: u.email,
      is_sys_admin: u.is_sys_admin,
      last_login_date: u.last_login_date,
      host,
    };
    if (!u.is_sys_admin && this.role) { out.role = this.role.name; out.role_id = this.role.id; }
    return out;
  }
}
