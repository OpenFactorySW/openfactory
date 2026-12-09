import { Readable } from 'node:stream';
import {
  InternalServerErrorException, NotFoundException, NotImplementedException, ServiceTypeGroups, ValidationException,
  type ConfigHandler, type HandlerContext, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { FileService, RemoteFileSystem, type BlobStore, type FileStream } from '@openfactory/file';
import { catalogEntry, readConfigTable } from '@openfactory/system';
import { GridFSBucket, type Db, type GridFSFile } from 'mongodb';
import { noSqlConfigHandler } from '../base/service.ts';
import { isPlainObject, phpEmpty } from '../base/util.ts';
import { MONGO_SPEC, mongoDatabase } from './index.ts';

/**
 * Servicio de archivos gridfs (GridFsService de df-mongodb, Apache-2.0) escrito sobre GridFSBucket de Node.
 * Los archivos se guardan por nombre completo (ruta) en el bucket; las carpetas son archivos "ruta/" vacíos.
 * El contenedor no se usa: todo vive en un único bucket por servicio.
 */

const GRIDFS_CLASS = 'DreamFactory\\Core\\MongoDb\\Components\\GridFsSystem';

function notApplicable(method: string): never {
  throw new NotImplementedException(`Method ${GRIDFS_CLASS}::${method} not applicable for current file system.`);
}

/** Fecha en formato DateTime::ATOM (UTC, con +00:00). */
function atom(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, '+00:00');
}

export class GridFsStore implements BlobStore {
  private bucket: GridFSBucket;
  constructor(private db: Db, private bucketName: string) {
    this.bucket = new GridFSBucket(db, bucketName ? { bucketName } : {});
  }

  private async findOne(name: string): Promise<GridFSFile | null> {
    try {
      return (await this.bucket.find({ filename: name }, { limit: 1 }).toArray())[0] ?? null;
    } catch (e) {
      throw new NotFoundException(`Could not find file "${name}": ${(e as Error).message}`);
    }
  }

  private meta(f: GridFSFile): Row {
    return {
      oid: String(f._id),
      name: f.filename,
      content_type: (f as unknown as Row).contentType ?? '',
      content_length: f.length,
      last_modified: atom(f.uploadDate),
      path: f.filename,
    };
  }

  async containerExists(): Promise<boolean> { return true; }
  async createContainer(): Promise<void> { notApplicable('createContainer'); }

  async listBlobs(_c: string, prefix: string, delimiter: string): Promise<Row[]> {
    const all = (await this.bucket.find({}).toArray()).map((f) => this.meta(f));
    let reduced = all.filter((b) => String(b.path).includes(prefix));
    if (!reduced.length && prefix) return [];
    if (!reduced.length) reduced = all;
    const prefixCnt = prefix.split('/').length;
    const out: Row[] = [];
    for (const b of reduced) {
      const path = String(b.path);
      if (b.name === prefix) continue;
      if (delimiter === '/') {
        const pathCnt = path.split('/').length;
        if (prefixCnt + 1 === pathCnt && path.endsWith('/')) out.push(b);
        else if (prefixCnt === pathCnt) out.push(b);
      } else out.push(b);
    }
    return out;
  }

  async blobExists(_c: string, name: string): Promise<boolean> {
    try { return (await this.findOne(name)) !== null; } catch { return false; }
  }

  async getBlobProperties(_c: string, name: string): Promise<Row> {
    const f = await this.findOne(name);
    if (!f) throw new NotFoundException(`File '${name}' does not exist in storage.`);
    return this.meta(f);
  }

  async getBlobData(_c: string, name: string): Promise<Buffer> {
    const f = await this.findOne(name);
    if (!f) throw new NotFoundException(`File '${name}' does not exist in storage.`);
    const chunks: Buffer[] = [];
    for await (const c of this.bucket.openDownloadStream(f._id)) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  }

  async putBlobData(_c: string, name: string, data: Buffer, type?: string): Promise<void> {
    // Como DreamFactory: sin tipo y con "/" en el nombre se marca como carpeta.
    const contentType = !type && name.indexOf('/') > 0 ? 'application/x-directory' : (type ?? '');
    try {
      const existing = await this.findOne(name);
      const up = this.bucket.openUploadStream(name);
      await new Promise<void>((resolve, reject) => {
        up.once('error', reject).once('finish', () => resolve());
        up.end(data);
      });
      // El driver de Node ya no acepta contentType al subir: se guarda en el documento de files como hace PHP.
      if (contentType) await this.db.collection(`${this.bucketName || 'fs'}.files`).updateOne({ _id: up.id }, { $set: { contentType } });
      if (existing && data.length) await this.bucket.delete(existing._id);
      else if (existing && !data.length) {
        // DreamFactory solo borra el anterior si escribió algo; con contenido vacío quedan los dos.
      }
    } catch (e) {
      throw new InternalServerErrorException(`Failed to create GridFS file "${name}": ${(e as Error).message}`);
    }
  }

  async copyBlob(): Promise<void> { notApplicable('copyBlob'); }

  async deleteBlob(_c: string, name: string): Promise<void> {
    const f = await this.findOne(name).catch(() => null);
    if (!f) {
      const ns = `${this.db.databaseName}.${this.bucketName || 'fs'}.files`;
      throw new NotFoundException(`Failed to delete GridFS file "${name}": File "{ "_id" : null }" not found in "${ns}"`);
    }
    await this.bucket.delete(f._id);
  }

  async streamBlob(_c: string, name: string): Promise<FileStream> {
    const f = await this.findOne(name);
    if (!f) throw new NotFoundException(`File '${name}' does not exist in storage.`);
    const ct = (f as unknown as Row).contentType as string | undefined;
    return {
      body: this.bucket.openDownloadStream(f._id) as unknown as Readable, size: f.length,
      contentType: ct || 'application/octet-stream', lastModified: f.uploadDate,
    };
  }
}

/** RemoteFileSystem con las diferencias de GridFsSystem: sin carpetas implícitas y borrado sin comprobación previa. */
export class GridFsFileSystem extends RemoteFileSystem {
  async folderExists(c: string, path: string): Promise<boolean> {
    const p = path ? path.replace(/\/*$/, '/') : '';
    if (!p) return true;
    return this.store.blobExists(c, p);
  }

  async deleteFile(c: string, path: string): Promise<void> {
    await this.store.deleteBlob(c, path);
  }

  async copyFolder(): Promise<void> { notApplicable('copyBlob'); }
}

function localConfig(raw: unknown): Row {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return isPlainObject(v) ? v : {};
  } catch { return {}; }
}

function gridFsConfigHandler(): ConfigHandler {
  const base = noSqlConfigHandler('gridfs', MONGO_SPEC);
  return {
    async load(serviceId, ctx) {
      const all = await base.load(serviceId, ctx);
      const svc = (await ctx.db('service').select('config').where('id', serviceId).first()) as Row | undefined;
      const bucket = localConfig(svc?.config).bucket_name ?? null;
      const out: Row = {};
      for (const [k, v] of Object.entries(all)) {
        if (k === 'cache_enabled') out.bucket_name = bucket;
        out[k] = v;
      }
      return out;
    },
    async save(serviceId, config, ctx) {
      const cur = ((await ctx.db('mongodb_config').where('service_id', serviceId).first()) as Row | undefined) ?? {};
      if (phpEmpty(config.container) && phpEmpty(config.database ?? cur.database)) {
        throw new ValidationException({ container: ['The container field is required.'] });
      }
      const { allow_upsert: _a, ...rest } = config;
      await base.save(serviceId, rest, ctx);
      if ('bucket_name' in config) {
        const svc = (await ctx.db('service').select('config').where('id', serviceId).first()) as Row | undefined;
        const local = localConfig(svc?.config);
        if (phpEmpty(config.bucket_name)) delete local.bucket_name; else local.bucket_name = String(config.bucket_name);
        await ctx.db('service').where('id', serviceId).update({ config: JSON.stringify(Object.keys(local).length ? local : []) });
      }
    },
    remove: base.remove,
    schema: base.schema,
  };
}

async function gridFsDriver(info: ServiceInfo, ctx: HandlerContext) {
  const cfg = await readConfigTable(MONGO_SPEC, info.id, ctx, false);
  for (const k of Object.keys(cfg)) if (typeof cfg[k] === 'string') cfg[k] = ctx.session.replaceLookups(cfg[k] as string, true);
  const svc = (await ctx.db('service').select('config').where('id', info.id).first()) as Row | undefined;
  const bucket = String(localConfig(svc?.config).bucket_name ?? '');
  const db = mongoDatabase(`gridfs:${info.name}`, cfg);
  return { driver: new GridFsFileSystem(new GridFsStore(db, bucket)), container: '' };
}

export const GRIDFS_TYPE: ServiceTypeDef = (() => {
  const e = catalogEntry('gridfs');
  return {
    name: 'gridfs', label: e?.label ?? 'GridFS', description: e?.description ?? '', group: e?.group ?? ServiceTypeGroups.FILE,
    singleton: false, dependenciesRequired: e?.dependencies_required ?? null, subscriptionRequired: e?.subscription_required ?? null,
    serviceDefinitionEditable: e?.service_definition_editable ?? false,
    config: gridFsConfigHandler(),
    factory: (info: ServiceInfo) => new FileService(info, gridFsDriver),
  };
})();
