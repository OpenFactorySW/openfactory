import {
  BadRequestException, InternalServerErrorException, NotFoundException, ServiceResponse, ServiceTypeGroups,
  type HandlerContext, type Row,
} from '@openfactory/core';
import { getFileService } from '@openfactory/file';
import { call, exceptionFromResponse, unwrap } from './calls.ts';
import { extension, phpJson } from './pkg.ts';
import { readZip, writeZip } from './zip.ts';

/** Packager de df-core: paquetes de una app (.dfpkg) con su descripción, servicios, esquemas y archivos. */
export const PACKAGER_EXTENSION = 'dfpkg';
const DEFAULT_URL = 'index.html';
const AppTypes = { NONE: 0, STORAGE_SERVICE: 1, URL: 2, PATH: 3 } as const;

/** camelize de DreamFactory: "my app" -> "MyApp". */
function camelize(s: string): string {
  return s.replace(/[_\-\s]+/g, ' ').split(' ').filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
}

async function defaultStorageServiceId(ctx: HandlerContext): Promise<number | null> {
  const r = (await ctx.db('service').select('id').where('type', 'local_file').orderBy('id').first()) as Row | undefined;
  return r ? Number(r.id) : null;
}

async function loadZip(file: { name: string; data: Buffer } | string): Promise<Map<string, Uint8Array>> {
  const name = typeof file === 'string' ? file : file.name;
  if (extension(name) !== PACKAGER_EXTENSION) {
    throw new BadRequestException(`Only package files ending with '${PACKAGER_EXTENSION}' are allowed for import.`);
  }
  let data: Uint8Array;
  if (typeof file === 'string') {
    try {
      const res = await fetch(file);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = new Uint8Array(await res.arrayBuffer());
    } catch (e) {
      throw new InternalServerErrorException(`Failed to import package from ${file}. ${(e as Error).message}`);
    }
  } else data = new Uint8Array(file.data);
  try { return await readZip(data); } catch { throw new InternalServerErrorException('Error opening zip file.'); }
}

function json(entries: Map<string, Uint8Array>, name: string): unknown {
  const raw = entries.get(name);
  if (!raw) return undefined;
  entries.delete(name);
  try { return JSON.parse(Buffer.from(raw).toString('utf8')); } catch { return null; }
}

/** importAppFromPackage: crea la app y luego servicios, esquemas, datos y archivos del paquete. */
export async function importAppPackage(
  ctx: HandlerContext, file: { name: string; data: Buffer } | string,
  storageServiceId: unknown = null, storageContainer: unknown = null,
): Promise<unknown> {
  const zip = await loadZip(file);
  const info = (json(zip, 'description.json') ?? json(zip, 'app.json')) as Row | undefined;
  if (!info) throw new BadRequestException('No application description file in this package file.');
  info.name = info.api_name ?? info.name;
  const record: Row = { ...info, storage_service_id: storageServiceId || null, storage_container: storageContainer || null };
  await sanitizeAppRecord(ctx, record);

  const res = await call(ctx, 'POST', 'system', 'app', { fields: '*' }, [record], false);
  if (res.status >= 300) {
    throw new InternalServerErrorException(`Could not create the application.\n${exceptionFromResponse(res).message}`);
  }
  const created = (unwrap(res.content) as Row[])[0];

  // Servicios (services.json): Service::create directo.
  const services = json(zip, 'services.json') as Row[] | undefined;
  if (services) {
    try {
      for (const s of services) {
        const r = await call(ctx, 'POST', 'system', 'service', {}, { resource: [s] }, false);
        if (r.status >= 300) throw exceptionFromResponse(r);
      }
    } catch (e) { throw new InternalServerErrorException(`Could not create the services.\n${(e as Error).message}`); }
  }
  const schema = json(zip, 'schema.json') as Row | undefined;
  if (schema) {
    const list = schema.service as Row[] | undefined;
    if (!list?.length) throw new BadRequestException('Could not create the database tables for this application.\nDatabase service or schema not found in schema.json.');
    for (const s of list) {
      if (!s.table || (Array.isArray(s.table) && !s.table.length)) continue;
      const r = await call(ctx, 'POST', String(s.name), '_schema', {}, { resource: s.table }, true);
      if (r.status >= 300) {
        const e = exceptionFromResponse(r);
        if ([404, 500].includes(e.statusCode)) throw e;
        console.warn(`Failed to create schema. ${e.message}`);
      }
    }
  }
  const data = json(zip, 'data.json') as Row | undefined;
  if (data) {
    const list = data.service as Row[] | undefined;
    if (!list?.length) throw new BadRequestException('Could not create the database tables for this application.\nDatabase service or data not found.');
    for (const s of list) {
      for (const t of (s.table ?? []) as Row[]) {
        const r = await call(ctx, 'POST', String(s.name), `_table/${t.name}`, {}, { resource: t.record }, true);
        if (r.status >= 300) {
          const e = exceptionFromResponse(r);
          if ([404, 500].includes(e.statusCode)) throw e;
          console.warn(`Failed to insert data. ${e.message}`);
        }
      }
    }
  }
  if (Number(record.type ?? 0) === AppTypes.STORAGE_SERVICE) {
    const ssId = record.storage_service_id ?? await defaultStorageServiceId(ctx);
    const folder = String(record.storage_container ?? camelize(String(record.name)));
    let fs;
    try { fs = await getFileService(ctx, Number(ssId)); } catch {
      throw new InternalServerErrorException(`App record created, but failed to import files due to unknown storage service with id '${ssId}'.`);
    }
    try {
      // Lo que queda en el zip son los archivos de la app.
      const files = [...zip.entries()];
      const rest = await writeZip(files);
      await fs.extractZip(folder.replace(/\/*$/, '/'), Buffer.from(rest));
    } finally { await fs.driver.close?.().catch(() => undefined); }
  }
  return created;
}

async function sanitizeAppRecord(ctx: HandlerContext, r: Row): Promise<void> {
  if (!r.name) throw new BadRequestException('No App name provided in description.json');
  if (r.type === undefined || r.type === null) r.type = AppTypes.NONE;
  if (r.active !== undefined && r.is_active === undefined) { r.is_active = r.active; delete r.active; }
  else if (r.is_active === undefined) r.is_active = true;
  if (Number(r.type) === AppTypes.STORAGE_SERVICE) {
    if (r.storage_service_id) {
      const name = await ctx.platform.services.getServiceNameById(Number(r.storage_service_id));
      const type = name ? await ctx.platform.services.getServiceTypeByName(name) : undefined;
      if (!type || ctx.platform.services.getServiceType(type)?.group !== ServiceTypeGroups.FILE) throw new BadRequestException('Invalid Storage Service provided.');
    } else r.storage_service_id = await defaultStorageServiceId(ctx);
    r.storage_container = r.storage_container ? String(r.storage_container).replace(/^\/+|\/+$/g, '') : camelize(String(r.name));
  } else {
    r.storage_service_id = null;
    r.storage_container = null;
  }
  r.url = r.url === undefined ? DEFAULT_URL : String(r.url ?? '').replace(/^\/+/, '');
  if (r.path !== undefined && r.path !== null) r.path = String(r.path).replace(/^\/+/, '');
  if (Number(r.type) === AppTypes.STORAGE_SERVICE || Number(r.type) === AppTypes.PATH) {
    if (!r.path) throw new BadRequestException('No Application Path provided in description.json');
  } else if (Number(r.type) === AppTypes.URL && !r.url) {
    throw new BadRequestException('No Application URL provided in description.json');
  }
}

/** exportAppAsPackage: descarga el .dfpkg de una app (GET system/app/{id}?pkg=true). */
export async function exportAppPackage(ctx: HandlerContext, appId: string, services: string[], schemas: Row, includeFiles: boolean): Promise<ServiceResponse> {
  const app = (await ctx.db('app').where('id', Number(appId)).first()) as Row | undefined;
  if (!app) throw new NotFoundException(`App not found in database with app id - ${appId}`);
  const files: [string, Uint8Array][] = [];
  const add = (name: string, v: unknown) => files.push([name, new Uint8Array(Buffer.from(phpJson(v)))]);
  add('description.json', {
    name: app.name, description: app.description, is_active: !!Number(app.is_active), type: Number(app.type),
    path: app.path, url: app.url, requires_fullscreen: !!Number(app.requires_fullscreen),
    allow_fullscreen_toggle: !!Number(app.allow_fullscreen_toggle), toggle_location: app.toggle_location,
  });
  if (services.length) {
    const out: Row[] = [];
    for (const s of services) {
      const q = ctx.db('service');
      const row = (/^\d+$/.test(s) ? await q.where('id', Number(s)).first() : await q.where({ name: s, deletable: 1 }).first()) as Row | undefined;
      if (!row) continue;
      const def = ctx.platform.services.getServiceType(String(row.type));
      const config = def?.config ? await def.config.load(Number(row.id), ctx) : [];
      out.push({ name: row.name, label: row.label, description: row.description, type: row.type, is_active: !!Number(row.is_active), mutable: !!Number(row.mutable), deletable: !!Number(row.deletable), config });
    }
    if (out.length) add('services.json', out);
  }
  const schemaOut: Row[] = [];
  for (const [svc, comp] of Object.entries(schemas ?? {})) {
    const component = Array.isArray(comp) ? comp.join(',') : String(comp ?? '');
    const q = ctx.db('service');
    const row = (/^\d+$/.test(svc) ? await q.where('id', Number(svc)).first() : await q.where({ name: svc, deletable: 1 }).first()) as Row | undefined;
    if (!row || !component || row.type !== 'sql_db') continue;
    const r = await call(ctx, 'GET', svc, '_schema', { ids: component }, undefined, true);
    if (r.status >= 300) throw exceptionFromResponse(r);
    schemaOut.push({ name: svc, table: unwrap(r.content) });
  }
  if (schemaOut.length) add('schema.json', { service: schemaOut });
  if (Number(app.type) === AppTypes.STORAGE_SERVICE && includeFiles) {
    const ssId = app.storage_service_id ?? await defaultStorageServiceId(ctx);
    if (!ssId) throw new InternalServerErrorException('Can not find storage service identifier.');
    const fs = await getFileService(ctx, Number(ssId)).catch(() => {
      throw new InternalServerErrorException(`Can not find storage service by identifier '${ssId}''.`);
    });
    try {
      const folder = String(app.storage_container ?? '');
      if (await fs.driver.folderExists(fs.container, folder.replace(/\/*$/, '/'))) {
        const zipped = await readZip(await fs.folderAsZip(folder.replace(/\/*$/, '/')));
        for (const [n, d] of zipped) files.push([n, d]);
      }
    } finally { await fs.driver.close?.().catch(() => undefined); }
  }
  const data = await writeZip(files);
  const name = `${app.name}.${PACKAGER_EXTENSION}`;
  return new ServiceResponse(Buffer.from(data), 200, 'application/zip', {
    'Content-Disposition': `attachment; filename="${name}";`, 'Content-Length': String(data.length),
  });
}
