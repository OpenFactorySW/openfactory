import { mkdirSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import {
  BadRequestException, ForbiddenException, InternalServerErrorException, RestException, ServiceTypeGroups, SessionContext,
  toRestException, type FastifyInstance, type HandlerContext, type Platform, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { catalogEntry, configTableHandler, readConfigTable, type ConfigTableSpec } from '@openfactory/system';
import { LocalFileSystem } from './drivers/local.ts';
import { RemoteFileSystem } from './drivers/remote.ts';
import { TreeFileSystem } from './drivers/tree.ts';
import { FileService, fileResponse, type DriverFactory } from './service.ts';
import type { FileDriver } from './drivers/types.ts';

export * from './util.ts';
export * from './service.ts';
export * from './drivers/types.ts';
export { ZipWriter, readZipEntries, zipToBuffer, zipToTempFile, type ZipEntry, type ZipSource } from './zip.ts';
export { LocalFileSystem } from './drivers/local.ts';
export { RemoteFileSystem, type BlobStore } from './drivers/remote.ts';

/** Carpeta de almacenamiento de la instancia (df.storage_path). */
export function storagePath(): string {
  return resolve(process.env.DF_MANAGED_STORAGE_PATH || './storage');
}

interface FileTypeDef { spec: ConfigTableSpec; driver: (cfg: Row, info: ServiceInfo) => Promise<{ driver: FileDriver; container: string }> }

const TYPES: Record<string, FileTypeDef> = {
  local_file: {
    spec: { files: true, fields: [] },
    async driver(cfg) {
      let root = String(cfg.container ?? '');
      if (!root || root === 'local') root = resolve(storagePath(), 'app');
      else if (!isAbsolute(root)) root = resolve(storagePath(), root.replace(/^\/+/, ''));
      try { mkdirSync(root, { recursive: true }); } catch {
        throw new InternalServerErrorException('Local file service folder mis-configured. Please check configuration for file service.');
      }
      return { driver: new LocalFileSystem(root), container: '' };
    },
  },
  aws_s3: {
    spec: { table: 'aws_config', fields: ['key', 'secret', 'region'], encrypted: ['key', 'secret'], masked: ['secret'], files: true },
    async driver(cfg, info) {
      const container = String(cfg.container ?? '');
      if (!container) throw new InternalServerErrorException(`S3 file service bucket not specified. Please check configuration for file service - ${info.name}`);
      const { S3Store } = await import('./drivers/s3.ts');
      return { driver: new RemoteFileSystem(new S3Store(cfg)), container };
    },
  },
  azure_blob: {
    spec: { table: 'azure_config', fields: ['account_name', 'account_key', 'protocol'], encrypted: ['account_name', 'account_key'], masked: ['account_key'], files: true },
    async driver(cfg, info) {
      const container = String(cfg.container ?? '');
      if (!container) throw new InternalServerErrorException(`Azure Blob container not specified. Please check configuration for file service - ${info.name}`);
      const { AzureStore } = await import('./drivers/azure.ts');
      return { driver: new RemoteFileSystem(new AzureStore(cfg)), container };
    },
  },
  ftp_file: {
    spec: {
      table: 'ftp_service_config', fields: ['host', 'port', 'username', 'password', 'ssl', 'timeout', 'passive'],
      encrypted: ['password'], masked: ['password'], casts: { port: 'integer', ssl: 'boolean', timeout: 'integer', passive: 'boolean' },
      defaults: { port: 21, ssl: 0, timeout: 90, passive: 1 }, files: true,
    },
    async driver(cfg) {
      const { FtpAdapter } = await import('./drivers/adapters.ts');
      return { driver: new TreeFileSystem(new FtpAdapter(cfg, String(cfg.container ?? ''))), container: '' };
    },
  },
  sftp_file: {
    spec: {
      table: 'sftp_service_config', fields: ['host', 'port', 'username', 'password', 'timeout', 'host_fingerprint', 'private_key'],
      encrypted: ['password', 'private_key'], masked: ['password'], casts: { port: 'integer', timeout: 'integer' },
      defaults: { port: 22, timeout: 90 }, files: true,
    },
    async driver(cfg) {
      const { SftpAdapter } = await import('./drivers/adapters.ts');
      return { driver: new TreeFileSystem(new SftpAdapter(cfg, String(cfg.container ?? ''))), container: '' };
    },
  },
  webdav_file: {
    spec: {
      table: 'webdav_service_config', fields: ['base_uri', 'username', 'password', 'auth_type', 'encoding', 'proxy'],
      encrypted: ['password'], masked: ['password'], casts: { auth_type: 'integer', encoding: 'integer' }, files: true,
    },
    async driver(cfg) {
      const { WebDavAdapter } = await import('./drivers/adapters.ts');
      return { driver: new TreeFileSystem(new WebDavAdapter(cfg, String(cfg.container ?? ''))), container: '' };
    },
  },
};

export const FILE_TYPES = Object.keys(TYPES);

function translate(v: unknown, ctx: HandlerContext): unknown {
  if (typeof v === 'string') return ctx.session.replaceLookups(v, true);
  return v;
}

function fileServiceType(name: string): ServiceTypeDef {
  const def = TYPES[name];
  const e = catalogEntry(name);
  const factory: DriverFactory = async (info, ctx) => {
    const cfg = await readConfigTable(def.spec, info.id, ctx, false);
    for (const k of Object.keys(cfg)) cfg[k] = translate(cfg[k], ctx);
    return def.driver(cfg, info);
  };
  return {
    name, label: e?.label ?? name, description: e?.description ?? '', group: e?.group ?? ServiceTypeGroups.FILE,
    singleton: false, dependenciesRequired: e?.dependencies_required ?? null, subscriptionRequired: e?.subscription_required ?? null,
    serviceDefinitionEditable: e?.service_definition_editable ?? false,
    config: configTableHandler(name, def.spec),
    factory: (info: ServiceInfo) => new FileService(info, factory),
  };
}

/** Servicio de archivos por id o nombre, listo para usar (scripts en archivos, adjuntos, paquetes). */
export async function getFileService(ctx: HandlerContext, idOrName: number | string): Promise<FileService> {
  const name = typeof idOrName === 'number' ? await ctx.platform.services.getServiceNameById(idOrName) : idOrName;
  if (!name) throw new BadRequestException(`Storage service '${idOrName}' not found.`);
  const svc = await ctx.platform.services.getService(name, ctx);
  if (!(svc instanceof FileService)) throw new BadRequestException('Service requested is not a file storage service.');
  return svc.init(ctx);
}

/** Lee un archivo de un servicio de archivos. */
export async function readStorageFile(ctx: HandlerContext, idOrName: number | string, path: string): Promise<Buffer> {
  const svc = await getFileService(ctx, idOrName);
  try {
    return await svc.driver.getFileContent(svc.container, path.replace(/^\/+/, ''));
  } finally {
    await svc.driver.close?.().catch(() => undefined);
  }
}

/** Registra los tipos de servicio de archivos. Llamar después de registerSystem. */
export function registerFiles(platform: Platform): void {
  for (const t of FILE_TYPES) platform.services.addType(fileServiceType(t));
}

/**
 * Rutas públicas de almacenamiento (StorageController de df-file): GET /{servicio}/{ruta} sirve los
 * archivos que están dentro de las rutas públicas del servicio, sin autenticación.
 * fallback atiende las rutas que no son de un servicio de archivos (archivos estáticos).
 */
export function registerStorageRoutes(
  app: FastifyInstance, platform: Platform,
  fallback?: (req: unknown, reply: unknown) => unknown,
): void {
  const prefix = (process.env.DF_STORAGE_ROUTE_PREFIX ?? '').replace(/^\/+|\/+$/g, '');
  const route = prefix ? `/${prefix}/:storage/*` : '/:storage/*';
  app.get(route, async (req, reply) => {
    const params = req.params as { storage: string; '*': string };
    const storage = params.storage.toLowerCase();
    const path = decodeURIComponent(params['*'] ?? '');
    const isFileSvc = !!(await platform.db('service').where('name', storage).first().catch(() => null))
      && FILE_TYPES.includes(String((await platform.services.getServiceTypeByName(storage)) ?? ''));
    if (!isFileSvc && fallback) return fallback(req, reply);
    try {
      const session = new SessionContext();
      const ctx: HandlerContext = { platform, session, db: platform.db, baseUrl: '', requestUrl: req.url };
      const svc = await getFileService(ctx, storage);
      if (!svc.isPublicPath(path)) throw new ForbiddenException('Access denied, please contact your system administrator.');
      let f;
      try { f = await svc.driver.streamFile(svc.container, path); } finally { await svc.driver.close?.().catch(() => undefined); }
      const res = fileResponse(path, f, false);
      for (const [k, v] of Object.entries(res.headers)) reply.header(k, v);
      reply.header('content-type', res.contentType);
      return reply.status(200).send(res.content as never);
    } catch (e) {
      const r = e instanceof RestException ? e : toRestException(e);
      return reply.status(r.statusCode || 500).header('content-type', 'text/html').send(r.message);
    }
  });
}

export { FileService };
