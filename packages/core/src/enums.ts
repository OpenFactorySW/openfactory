/** Verbos HTTP soportados por la API, igual que DreamFactory\Core\Enums\Verbs. */
export const Verbs = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
export type Verb = (typeof Verbs)[number];

/** Máscara de verbos para permisos (role_service_access.verb_mask). */
export const VerbsMask = {
  NONE: 0,
  GET: 1,
  POST: 2,
  PUT: 4,
  PATCH: 8,
  DELETE: 16,
  OPTIONS: 32,
  HEAD: 64,
  COPY: 128,
  TRACE: 256,
  CONNECT: 512,
} as const;

export function verbToMask(verb: string): number {
  const v = verb.toUpperCase();
  // DreamFactory trata HEAD como GET al chequear permisos (cleanAction).
  if (v === 'HEAD') return VerbsMask.GET;
  return (VerbsMask as Record<string, number>)[v] ?? VerbsMask.NONE;
}

export function maskToVerbs(mask: number): string[] {
  const out: string[] = [];
  for (const v of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const) if (mask & VerbsMask[v]) out.push(v);
  return out;
}

export function verbsToMask(verbs: string[] | string | number | null | undefined): number {
  if (typeof verbs === 'number') return verbs;
  if (verbs == null) return 0;
  const list = Array.isArray(verbs) ? verbs : String(verbs).split(',');
  return list.reduce((m, v) => m | verbToMask(String(v).trim()), 0);
}

/** Quién hace la petición: la API externa o un script interno. */
export const RequestorTypes = { NONE: 0, API: 1, SCRIPT: 2 } as const;

/** Nombres de parámetros de consulta, igual que DreamFactory\Core\Enums\ApiOptions. */
export const ApiOptions = {
  FIELDS: 'fields',
  FIELDS_ALL: '*',
  RELATED: 'related',
  IDS: 'ids',
  ID_FIELD: 'id_field',
  ID_TYPE: 'id_type',
  FILTER: 'filter',
  PARAMS: 'params',
  LIMIT: 'limit',
  OFFSET: 'offset',
  ORDER: 'order',
  GROUP: 'group',
  INCLUDE_COUNT: 'include_count',
  INCLUDE_SCHEMA: 'include_schema',
  AS_LIST: 'as_list',
  CONTINUE: 'continue',
  ROLLBACK: 'rollback',
  FORCE: 'force',
  COUNT_ONLY: 'count_only',
  REFRESH: 'refresh',
} as const;

export const ServiceTypeGroups = {
  SYSTEM: 'System',
  USER: 'User',
  DATABASE: 'Database',
  FILE: 'File',
  EMAIL: 'Email',
  SCRIPT: 'Script',
  REMOTE: 'Remote Service',
  CACHE: 'Cache',
  NOTIFICATION: 'Notification',
  OAUTH: 'OAuth',
  LDAP: 'LDAP',
  SSO: 'SSO',
  SOURCE_CONTROL: 'Source Control',
  API_DOC: 'API Doc',
  IOT: 'IoT',
  LOG: 'Log',
} as const;
