import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException, ForbiddenException, SystemModel, ValidationException, hashPassword, maskToVerbs, verbsToMask,
  type ModelContext, type Row,
} from '@openfactory/core';

/**
 * Modelos de sistema. Cada uno reproduce el comportamiento observable del modelo Eloquent
 * equivalente de df-core (validación, columnas ocultas, atributos agregados y hooks).
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Regla "min" de Laravel para cadenas. */
function minLen(errors: Record<string, string[]>, field: string, v: unknown, n: number): void {
  if (v != null && v !== '' && String(v).length < n) (errors[field] ??= []).push(`The ${field} must be at least ${n} characters.`);
}

function throwIf(errors: Record<string, string[]>): void {
  if (Object.keys(errors).length) throw new ValidationException(errors);
}

function confirmationExpired(row: Row, ttlMinutes = 1440): boolean {
  const code = row.confirm_code;
  if (code === 'y' || code == null) return false;
  const last = Date.parse(String(row.last_modified_date ?? '').replace(' ', 'T') + 'Z');
  return Number.isFinite(last) && Date.now() - last > ttlMinutes * 60_000;
}

/** Usuario (base común de admin y no-admin). */
function userModel(isAdmin: boolean): SystemModel {
  return new SystemModel({
    table: 'user',
    hidden: ['is_sys_admin', 'password', 'remember_token', 'security_answer'],
    appends: {
      confirmed: (r) => r.confirm_code === 'y' || r.confirm_code == null,
      expired: (r) => confirmationExpired(r),
    },
    scope: (qb) => { qb.where('is_sys_admin', isAdmin ? 1 : 0); },
    createDefaults: { is_sys_admin: isAdmin ? 1 : 0 },
    required: { name: '', email: '' },
    async validate(rec, op) {
      const errors: Record<string, string[]> = {};
      if (rec.email != null && rec.email !== '' && !EMAIL_RE.test(String(rec.email))) (errors.email ??= []).push('The email must be a valid email address.');
      for (const f of ['name', 'email']) if (rec[f] != null && String(rec[f]).length > 255) (errors[f] ??= []).push(`The ${f} may not be greater than 255 characters.`);
      if (rec.username != null && rec.username !== '') {
        minLen(errors, 'username', rec.username, 6);
        if (/\s/.test(String(rec.username))) (errors.username ??= []).push('The username format is invalid.');
        const dup = await op.ctx.db('user').where('username', rec.username as string).whereNot('id', (op.id ?? 0) as number).first();
        if (dup) (errors.username ??= []).push('The username has already been taken.');
      }
      throwIf(errors);
      if (rec.password != null && rec.password !== '') {
        const pe: Record<string, string[]> = {};
        minLen(pe, 'password', rec.password, 6);
        throwIf(pe);
      }
    },
    async beforeSave(rec, op) {
      const out: Row = { ...rec };
      delete out.is_sys_admin;
      if (op.isCreate) {
        out.is_sys_admin = isAdmin ? 1 : 0;
        if (out.username == null || out.username === '') out.username = out.email;
      }
      if (out.password != null && out.password !== '') {
        out.password = await hashPassword(String(out.password));
        // Al fijar contraseña la cuenta queda confirmada (salvo confirmación explícita "y").
        if (!op.isCreate) {
          const cur = await op.ctx.db('user').select('confirm_code').where('id', op.id as number).first();
          if (cur && cur.confirm_code !== 'y' && cur.confirm_code != null) out.confirm_code = null;
        } else if (out.confirm_code !== 'y') out.confirm_code = null;
      } else delete out.password;
      if (out.security_answer != null && out.security_answer !== '') out.security_answer = await hashPassword(String(out.security_answer));
      return out;
    },
    beforeDelete(row, ctx) {
      if (ctx.session.user && Number(row.id) === ctx.session.user.id) throw new ForbiddenException('Cannot delete your account.');
    },
  });
}

export const adminModel = userModel(true);
export const userModelNonAdmin = userModel(false);

/** Asignación usuario-app-rol: una sola por par usuario/app. */
export const userAppRoleModel = new SystemModel({
  table: 'user_to_app_to_role',
  async validate(rec, op) {
    if (rec.user_id && rec.app_id) {
      const m = await op.ctx.db('user_to_app_to_role').where({ app_id: rec.app_id, user_id: rec.user_id }).first();
      if (m && String(m.id) !== String(rec.id ?? '')) {
        throw new BadRequestException('Multiple user-to-app-to-role assignment. You can only have a single user-to-app-to-role assignment.');
      }
    }
  },
});

export const roleServiceAccessModel = new SystemModel({ table: 'role_service_access', casts: { filters: 'array' } });

export const roleModel = new SystemModel({
  table: 'role',
  required: { name: '' },
  beforeSave(rec) {
    if (typeof rec.description === 'string' && rec.description.length > 255) return { ...rec, description: rec.description.slice(0, 255) };
    return rec;
  },
});

/** Tipos de app, como DreamFactory\Core\Enums\AppTypes. */
export const AppTypes = { NONE: 0, STORAGE_SERVICE: 1, URL: 2, PATH: 3, GIT: 4 } as const;

export function generateApiKey(name: string): string {
  return createHash('sha256').update(`${name}${Date.now()}${randomBytes(16).toString('hex')}`).digest('hex');
}

function urlJoin(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

async function launchUrl(r: Row, ctx: ModelContext): Promise<string> {
  const base = ctx.services?.baseUrl ?? '';
  switch (Number(r.type)) {
    case AppTypes.STORAGE_SERVICE: {
      if (!r.storage_service_id || !ctx.services) return '';
      const svc = await ctx.services.nameById(Number(r.storage_service_id));
      if (!svc) return '';
      let u = `${svc}/`;
      if (r.storage_container) u += String(r.storage_container).replace(/^\/+|\/+$/g, '');
      if (r.path) u += '/' + String(r.path).replace(/^\/+/, '');
      return urlJoin(base, u);
    }
    case AppTypes.PATH: return urlJoin(base, String(r.path ?? ''));
    case AppTypes.URL: return (r.url as string) ?? '';
    default: return '';
  }
}

export const appModel = new SystemModel({
  table: 'app',
  appends: { launch_url: launchUrl },
  required: { name: '' },
  validate(rec) {
    if (rec.api_key != null && rec.api_key !== '' && !/^[A-Za-z0-9]{64,}$/.test(String(rec.api_key))) {
      throw new ValidationException({ api_key: ['The api key must be at least 64 characters.'] });
    }
  },
  async beforeSave(rec, op) {
    if (!op.isCreate) return rec;
    const out = { ...rec };
    const key = out.api_key as string | undefined;
    const taken = key ? await op.ctx.db('app').where('api_key', key).first() : null;
    if (!key || taken) out.api_key = generateApiKey(String(out.name ?? ''));
    return out;
  },
});

export const corsModel = new SystemModel({
  table: 'cors_config',
  required: { path: 'The path is required.', origin: 'The origin is required.' },
  beforeSave(rec) {
    if ('method' in rec) return { ...rec, method: verbsToMask(rec.method as never) };
    return rec;
  },
  afterRead(row) {
    if ('method' in row) row.method = maskToVerbs(Number(row.method ?? 0));
    return row;
  },
});

const LOOKUP_MASK = '**********';

/** Lookups globales (sin app, rol ni usuario). */
export const lookupModel = new SystemModel({
  table: 'lookup',
  hidden: ['app_id', 'role_id', 'user_id'],
  casts: { value: 'encrypted' },
  alwaysFields: ['private'],
  // BaseSystemLookup: el valor de un lookup privado se devuelve enmascarado y la máscara no se guarda.
  afterRead(row) {
    if (row.private === true && row.value !== null && row.value !== undefined) row.value = LOOKUP_MASK;
    return row;
  },
  beforeSave(rec) {
    if (rec.value !== LOOKUP_MASK) return rec;
    const out = { ...rec };
    delete out.value;
    return out;
  },
  scope: (qb) => { qb.whereNull('app_id').whereNull('role_id').whereNull('user_id'); },
  required: { name: '' },
  async validate(rec, op) {
    if (op.isCreate || !('name' in rec)) return;
    const cur = await op.ctx.db('lookup').where('id', op.id as number).first();
    if (cur && String(cur.name).toLowerCase() !== String(rec.name).toLowerCase()) {
      const dup = await op.ctx.db('lookup').whereNull('app_id').whereNull('role_id').whereNull('user_id').where('name', rec.name as string).first();
      if (dup) throw new BadRequestException('Lookup name can not be modified to one that already exists.');
    }
  },
});

function jsonIfArray(v: unknown): unknown { return Array.isArray(v) || (v && typeof v === 'object') ? JSON.stringify(v) : v; }
function arrayIfJson(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  const s = v.trim();
  if (!s.startsWith('[') && !s.startsWith('{')) return v;
  try { return JSON.parse(s); } catch { return v; }
}

export const emailTemplateModel = new SystemModel({
  table: 'email_template',
  required: { name: '' },
  beforeSave(rec) {
    const out = { ...rec };
    for (const f of ['to', 'cc', 'bcc', 'attachment']) if (f in out) out[f] = jsonIfArray(out[f]);
    return out;
  },
  afterRead(row) {
    for (const f of ['to', 'cc', 'bcc', 'attachment']) if (f in row) row[f] = arrayIfJson(row[f]);
    return row;
  },
});

export const customModel = new SystemModel({
  table: 'system_custom',
  pk: 'name',
  casts: { value: 'array' },
  fillable: ['name', 'value'],
  required: { name: '' },
});

const SERVICE_NAME_RE = /^[A-Za-z0-9_-]+$/;

export const serviceModel = new SystemModel({
  table: 'service',
  casts: { config: 'array' },
  required: { name: '', type: '' },
  validate(rec) {
    if (rec.name != null && !SERVICE_NAME_RE.test(String(rec.name))) {
      throw new ValidationException({ name: ['Service name should only contain letters, numbers, underscores and dashes.'] });
    }
  },
  beforeSave(rec, op) {
    const out = { ...rec };
    if (op.isCreate && (out.label == null || out.label === '')) out.label = out.name;
    if (typeof out.name === 'string') out.name = out.name.toLowerCase();
    return out;
  },
});

export const serviceDocModel = new SystemModel({ table: 'service_doc' });
