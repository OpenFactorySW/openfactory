import { get, resources, type Row } from './api';

export interface ServiceType { name: string; label: string; description: string; group: string; config_schema: Row[] | null }

let typesCache: Promise<ServiceType[]> | null = null;
export function serviceTypes(): Promise<ServiceType[]> {
  typesCache ??= get('system/service_type').then((d) => resources<ServiceType>(d)).catch((e) => { typesCache = null; throw e; });
  return typesCache;
}

/** Servicios cuyo tipo pertenece a uno de los grupos (Database, File, Email...). */
export async function servicesByGroup(...groups: string[]): Promise<Row[]> {
  const [types, services] = await Promise.all([serviceTypes(), get('system/service', { fields: 'id,name,label,type,is_active' }).then(resources)]);
  const want = new Set(types.filter((t) => groups.some((g) => t.group.toLowerCase() === g.toLowerCase())).map((t) => t.name));
  return services.filter((s) => want.has(s.type)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

export const VERBS = [
  { bit: 1, name: 'GET' }, { bit: 2, name: 'POST' }, { bit: 4, name: 'PUT' }, { bit: 8, name: 'PATCH' }, { bit: 16, name: 'DELETE' },
];
export const REQUESTORS = [{ bit: 1, name: 'API' }, { bit: 2, name: 'SCRIPT' }];

export function maskToList(mask: number, list: { bit: number; name: string }[]): number[] { return list.filter((v) => (mask & v.bit) !== 0).map((v) => v.bit); }
export function listToMask(bits: number[] | undefined): number { return (bits ?? []).reduce((a, b) => a | b, 0); }
