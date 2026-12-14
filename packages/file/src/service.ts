import {
  ApiOptions, BadRequestException, BaseRestService, InternalServerErrorException, NotFoundException, ServiceResponse,
  exceptionToResponse, toBool,
  type HandlerContext, type Row, type ServiceInfo, type ServiceRequest, type UploadedFile,
} from '@openfactory/core';
import { createReadStream } from 'node:fs';
import type { FileDriver, FileStream } from './drivers/types.ts';
import { readZipEntries, zipToBuffer, zipToTempFile, type ZipSource } from './zip.ts';
import { contentType, fileExtension, fixFolderPath, getNameFromPath, getParentFolder, httpDate, isZipContent, phpBasename } from './util.ts';

/** Crea el driver de un servicio a partir de su configuración (ya con lookups aplicados). */
export type DriverFactory = (info: ServiceInfo, ctx: HandlerContext) => Promise<{ driver: FileDriver; container: string }>;

function isList(v: unknown): v is Row[] {
  return Array.isArray(v);
}

/** cleanResources de ResourcesWrapper para listados de archivos. */
function cleanResources(resources: unknown, asList = false, identifier: string | null = null, fields: string | null = null, forceWrap = false): unknown {
  if (isList(resources)) {
    let list: unknown[] = resources;
    if (resources.length && resources[0] && typeof resources[0] === 'object') {
      const ids = (identifier ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      if (asList) {
        list = ids.length === 1
          ? resources.map((r) => r[ids[0]]).filter((v) => v !== undefined)
          : resources.map((r) => `(${ids.map((i) => r[i] ?? '').join(',')})`);
      } else if (!fields) {
        if (ids.length) list = resources.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => ids.includes(k))));
      } else if (fields !== ApiOptions.FIELDS_ALL) {
        const keep = fields.replace(/^,+|,+$/g, '').split(',').map((s) => s.trim());
        list = resources.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => keep.includes(k))));
      }
    }
    return { resource: list };
  }
  return forceWrap ? { resource: resources } : resources;
}

function unwrap(payload: unknown): Row[] {
  if (!payload || typeof payload !== 'object') return [];
  if (Array.isArray(payload)) return payload as Row[];
  const r = (payload as Row).resource;
  if (Array.isArray(r)) return r as Row[];
  if (r && typeof r === 'object') return [r as Row];
  return [];
}

/** Respuesta con un archivo (FileUtilities::sendFile). */
export function fileResponse(path: string, f: FileStream, download: boolean): ServiceResponse {
  const name = phpBasename(path);
  const ext = fileExtension(name);
  const headers: Record<string, string> = {};
  if (f.lastModified) headers['Last-Modified'] = httpDate(f.lastModified);
  headers['Content-Length'] = String(f.size);
  if (download || ext !== 'html') headers['Content-Disposition'] = download ? `attachment; filename="${name}";` : 'inline';
  headers['Cache-Control'] = 'private';
  headers.Expires = '0';
  headers.Pragma = 'public';
  return new ServiceResponse(f.body, 200, f.contentType, headers);
}

/** BaseFileService de df-file: carpetas y archivos de un almacenamiento. */
export class FileService extends BaseRestService {
  driver!: FileDriver;
  container = '';
  folderPath = '';
  filePath = '';
  publicPaths: string[] = [];

  constructor(info: ServiceInfo, private makeDriver: DriverFactory) {
    super(info);
    this.verbAliases = { PUT: 'POST' };
    const pp = (info.config as Row | undefined)?.public_path;
    this.publicPaths = Array.isArray(pp) ? pp.map(String) : [];
  }

  async init(ctx: HandlerContext): Promise<this> {
    if (!this.driver) {
      const { driver, container } = await this.makeDriver(this.info, ctx);
      this.driver = driver;
      this.container = container;
    }
    return this;
  }

  /** isPublicPath: el archivo está dentro de una de las rutas públicas. */
  isPublicPath(path: string): boolean {
    if (this.publicPaths.includes(path)) return true;
    const pub = this.publicPaths.map((p) => p.replace(/\/+$/, ''));
    const slash = path.lastIndexOf('/');
    const dir = (slash === -1 ? '' : path.slice(0, slash)).replace(/\/+$/, '');
    let cur = '';
    for (const p of dir.split('/')) {
      cur = cur ? `${cur}/${p}` : p;
      if (pub.includes(cur)) return true;
    }
    return false;
  }

  async handle(req: ServiceRequest, resourcePath: string, ctx: HandlerContext): Promise<ServiceResponse> {
    this.request = req;
    this.ctx = ctx;
    this.action = req.method === 'HEAD' ? 'GET' : req.method;
    const raw = resourcePath.replace(/^\/+/, '');
    this.resourcePath = raw.replace(/\/+$/, '');
    this.resourceParts = this.resourcePath ? this.resourcePath.split('/') : [];
    this.resource = this.resourceParts[0] ?? '';
    this.folderPath = '';
    this.filePath = '';
    if (raw) {
      if (raw.endsWith('/')) this.folderPath = raw;
      else {
        const parent = getParentFolder(raw);
        this.folderPath = (parent || '.') + '/';
        this.filePath = raw;
      }
    }
    try {
      await this.init(ctx);
    } catch (e) {
      return exceptionToResponse(e);
    }
    try {
      return await this.runPipeline();
    } finally {
      await this.driver.close?.().catch(() => undefined);
    }
  }

  protected eventTargets(): { name: string; resource: string }[] {
    if (this.filePath) return [{ name: `${this.info.name}.{file_path}`, resource: this.filePath }];
    if (this.folderPath) return [{ name: `${this.info.name}.{folder_path}`, resource: this.folderPath }];
    return [{ name: this.info.name, resource: this.resourcePath }];
  }

  async accessList(ctx: HandlerContext): Promise<string[]> {
    const list = await super.accessList(ctx);
    await this.init(ctx);
    try {
      for (const r of await this.driver.getFolder(this.container, '', false, true, true)) {
        list.push(String(r.path), `${r.path}*`);
      }
    } catch { /* sin carpetas */ }
    return list;
  }

  private async doSearch(search: string): Promise<Row[]> {
    const r = await this.driver.getFolder(
      this.container, this.folderPath,
      this.request.paramBool('include_files', true), this.request.paramBool('include_folders', true), this.request.paramBool('full_tree', false),
    );
    const s = search.toLowerCase();
    return r.filter((x) => phpBasename(String(x.path)).toLowerCase().includes(s));
  }

  protected async handleGET(): Promise<unknown> {
    const req = this.request;
    if (!this.folderPath && !this.filePath && req.paramBool('as_access_list')) {
      return { resource: await this.accessList(this.ctx) };
    }
    if (!this.filePath) {
      if (req.paramBool('zip')) {
        const zipName = !this.container && !this.folderPath ? `${this.info.name}_${Math.floor(Date.now() / 1000)}.zip`
          : `${phpBasename(this.folderPath) || this.container || this.info.name}.zip`;
        // El zip se arma en un archivo temporal (como DF), entrada por entrada, y se envía en streaming.
        const tmp = await zipToTempFile(this.folderZipEntries(this.folderPath));
        const body = createReadStream(tmp.path);
        body.once('close', () => { void tmp.cleanup(); });
        return fileResponse(zipName, { body, size: tmp.size, contentType: 'application/zip', lastModified: new Date() }, true);
      }
      if (req.paramBool('include_properties')) return this.driver.getFolderProperties(this.container, this.folderPath);
      const search = req.param('search');
      const result = search ? await this.doSearch(search) : await this.driver.getFolder(
        this.container, this.folderPath,
        req.paramBool('include_files', true), req.paramBool('include_folders', true), req.paramBool('full_tree', false),
      );
      return cleanResources(result, req.paramBool(ApiOptions.AS_LIST), req.param(ApiOptions.ID_FIELD) ?? 'path', req.param(ApiOptions.FIELDS) ?? ApiOptions.FIELDS_ALL, true);
    }
    if (!(await this.driver.fileExists(this.container, this.filePath))) {
      throw new NotFoundException(`The specified file '${this.filePath}' was not found in storage.`);
    }
    if (req.paramBool('include_properties')) {
      return this.driver.getFileProperties(this.container, this.filePath, req.paramBool('content'), req.paramBool('is_base64', true));
    }
    const f = await this.driver.streamFile(this.container, this.filePath);
    return fileResponse(this.filePath, f, req.paramBool('download'));
  }

  protected async handlePOST(): Promise<unknown> {
    const req = this.request;
    const extract = req.paramBool('extract');
    const clean = req.paramBool('clean');
    const checkExist = req.paramBool('check_exist');
    let result: unknown;
    if (!this.filePath) {
      const fileName = req.header('x-file-name');
      const folderName = req.header('x-folder-name');
      const url = req.param('url', '');
      const files = req.getFiles('files');
      if (fileName) {
        result = await this.handleFileContent(this.folderPath, fileName, req.rawContent(), req.contentType ?? '', extract, clean, checkExist);
      } else if (folderName) {
        const full = this.folderPath + folderName;
        await this.driver.createFolder(this.container, full, req.payload);
        result = { name: folderName, path: full };
      } else if (url) {
        const name = String((req.payload as Row | undefined)?.filename ?? req.param('filename') ?? '');
        const { content, name: urlName, type } = await importUrl(url);
        result = await this.handleFileContent(this.folderPath, name || urlName, content, type, extract, clean, checkExist);
      } else if (files?.length) {
        const out: Row[] = [];
        for (const f of files) out.push(await this.handleUploaded(this.folderPath, f.name, f, extract, clean, checkExist));
        result = cleanResources(out);
      } else {
        const data = unwrap(req.payload);
        if (data.length) result = cleanResources(await this.folderContentFromData(data));
        else {
          await this.driver.createFolder(this.container, this.folderPath);
          result = { name: phpBasename(this.folderPath), path: this.folderPath };
        }
      }
    } else {
      const name = phpBasename(this.filePath);
      const path = this.filePath.includes('/') ? getParentFolder(this.filePath) : '';
      const files = req.getFiles('files');
      if (!files?.length) {
        result = await this.handleFileContent(path, name, req.rawContent(), req.contentType ?? '', extract, clean, checkExist);
      } else {
        if (files.length > 1) throw new BadRequestException(`Multiple files uploaded to a single REST resource '${name}'.`);
        result = await this.handleUploaded(path, name, files[0], extract, clean, checkExist);
      }
    }
    return new ServiceResponse(result, 201);
  }

  protected async handlePATCH(): Promise<unknown> {
    const content = this.request.payload ?? {};
    if (!this.folderPath) await this.driver.updateContainerProperties(this.container, content);
    else if (!this.filePath) await this.driver.updateFolderProperties(this.container, this.folderPath, content);
    else await this.driver.updateFileProperties(this.container, this.filePath, content);
    return { success: true };
  }

  protected async handleDELETE(): Promise<unknown> {
    const req = this.request;
    const force = req.paramBool('force');
    const noCheck = req.paramBool('no_check');
    const contentOnly = req.paramBool('content_only');
    let result: unknown;
    if (!this.folderPath) {
      const content = unwrap(req.payload);
      if (!content.length) throw new BadRequestException('No resources given for delete.');
      result = await this.deleteFolderContent(content, '', force);
    } else if (!this.filePath) {
      const content = unwrap(req.payload);
      if (content.length) result = await this.deleteFolderContent(content, this.folderPath, force);
      else {
        await this.driver.deleteFolder(this.container, this.folderPath, force, contentOnly);
        result = { name: phpBasename(this.folderPath), path: this.folderPath };
      }
    } else {
      await this.driver.deleteFile(this.container, this.filePath, noCheck);
      result = { name: phpBasename(this.filePath), path: this.filePath };
    }
    return cleanResources(result);
  }

  // ------------------------------------------------------------------ ayudas

  async handleFileContent(destPath: string, destName: string, content: Buffer, ct: string, extract: boolean, clean: boolean, checkExist: boolean): Promise<Row> {
    const ext = fileExtension(destName);
    const type = ct || contentType(ext, content);
    if ((isZipContent(type) || ext === 'zip') && extract) {
      return this.extractZip(fixFolderPath(destPath), content, clean);
    }
    const full = fixFolderPath(destPath) + destName;
    await this.driver.writeFile(this.container, full, content, checkExist);
    return { name: destName, path: full, type: 'file' };
  }

  private async handleUploaded(destPath: string, name: string, f: UploadedFile, extract: boolean, clean: boolean, checkExist: boolean): Promise<Row> {
    if (f.error) throw new InternalServerErrorException(`Failed to upload file ${name}.\n${f.error}`);
    return this.handleFileContent(destPath, name || f.name, f.data, f.type === 'application/octet-stream' ? '' : f.type, extract, clean, checkExist);
  }

  /** extractZipFile: crea carpetas y escribe cada archivo del zip debajo de path. */
  async extractZip(path: string, zip: Buffer, clean = false, dropPath = ''): Promise<Row> {
    let entries: ReturnType<typeof readZipEntries>;
    try { entries = readZipEntries(zip); } catch (e) {
      throw new InternalServerErrorException(`Error opening temporary zip file. ${(e as Error).message}`);
    }
    if (clean && path) {
      try { await this.driver.deleteFolder(this.container, path, true, true); } catch (e) {
        throw new InternalServerErrorException(`Could not clean out existing directory ${path}.\n${(e as Error).message}`);
      }
    }
    for (const entry of entries) {
      let name = entry.name;
      if (!name) continue;
      if (dropPath) name = name.split(dropPath).join('');
      const full = path + name;
      if (full.endsWith('/')) {
        await this.driver.createFolder(this.container, full, undefined, false);
      } else {
        const parent = getParentFolder(full);
        if (parent) await this.driver.createFolder(this.container, parent, undefined, false);
        let data: Buffer;
        try { data = await entry.read(); } catch (e) {
          throw new InternalServerErrorException(`Error opening temporary zip file. ${(e as Error).message}`);
        }
        await this.driver.writeFile(this.container, full, data, false);
      }
    }
    return { name: path.replace(/\/+$/, ''), path, type: 'file' };
  }

  /** getFolderAsZip: el contenido de una carpeta en un zip (en memoria; para descargas, ver folderZipEntries). */
  async folderAsZip(path: string): Promise<Uint8Array> {
    return zipToBuffer(this.folderZipEntries(path));
  }

  /** Entradas del zip de una carpeta, leídas de a una con streamFile (sin cargar la carpeta entera). */
  async *folderZipEntries(path: string): AsyncGenerator<[string, ZipSource]> {
    const p = fixFolderPath(path);
    const items = await this.driver.getFolder(this.container, p, true, true, true);
    const prefix = this.driver.zipWithFullPath ? p : '';
    const files: string[] = [];
    const folders = new Set<string>();
    for (const it of items) {
      const full = String(it.path);
      const rel = full.slice(p.length);
      if (!rel) continue;
      if (full.endsWith('/')) folders.add(prefix + rel);
      else files.push(full);
    }
    const names = files.map((f) => prefix + f.slice(p.length));
    for (let i = 0; i < files.length; i++) {
      const f = await this.driver.streamFile(this.container, files[i]);
      yield [names[i], f.body];
    }
    // Carpetas vacías como entradas propias.
    for (const f of folders) {
      if (!names.some((k) => k.startsWith(f) && k !== f)) yield [f, null];
    }
    if (!files.length && !folders.size && p) yield [p, null];
  }

  private async folderContentFromData(data: Row[]): Promise<Row[]> {
    const out: Row[] = [];
    for (const r of data) {
      const name = String(r.name ?? '');
      const srcPath = r.source_path ? String(r.source_path) : '';
      const srcContainer = String(r.source_container ?? this.container);
      if (r.type === 'folder') {
        const n = name || (srcPath ? getNameFromPath(srcPath) : '');
        const full = `${this.folderPath}${n}/`;
        const entry: Row = { name: n, path: full, type: 'folder' };
        try {
          if (srcPath) {
            await this.driver.copyFolder(this.container, full, srcContainer, srcPath, true);
            if (toBool(r.delete_source)) await this.driver.deleteFolder(this.container, srcPath, true, false);
          } else {
            await this.driver.createFolder(this.container, full, r.content);
          }
        } catch (e) { entry.error = { message: (e as Error).message }; }
        out.push(entry);
      } else if (r.type === 'file') {
        const n = name || (srcPath ? getNameFromPath(srcPath) : '');
        const full = this.folderPath + n;
        if (srcPath) {
          const entry: Row = { name: n, path: full, type: 'file' };
          try {
            await this.driver.copyFile(this.container, full, srcContainer, srcPath, true);
            if (toBool(r.delete_source)) await this.driver.deleteFile(this.container, srcPath, false);
          } catch (e) { entry.error = { message: (e as Error).message }; }
          out.push(entry);
        } else if ('content' in r && r.content !== undefined) {
          const entry: Row = { name: n, path: full, type: 'file' };
          const text = typeof r.content === 'string' ? r.content : JSON.stringify(r.content ?? '');
          const buf = toBool(r.is_base64) ? Buffer.from(text, 'base64') : Buffer.from(text);
          try { await this.driver.writeFile(this.container, full, buf, false); } catch (e) { entry.error = { message: (e as Error).message }; }
          out.push(entry);
        }
      }
    }
    return out;
  }

  private async deleteFolderContent(data: Row[], root: string, force: boolean): Promise<unknown> {
    const r0 = fixFolderPath(root);
    const out: Row[] = [];
    for (const r of data) {
      const path = r.path ? String(r.path) : '';
      const name = r.name ? String(r.name) : '';
      let full: string;
      if (path) full = path;
      else if (name) full = `${r0}/${name}`;
      else throw new BadRequestException('No path or name provided for resource.');
      if (r.type === 'file') {
        const entry: Row = { name: r.name ?? null, path: r.path ?? null, type: 'file' };
        try { await this.driver.deleteFile(this.container, full.replace(/\/{2,}/g, '/'), false); } catch (e) { entry.error = { message: (e as Error).message }; }
        out.push(entry);
      } else if (r.type === 'folder') {
        const entry: Row = { name: r.name ?? null, path: r.path ?? null, type: 'folder' };
        try { await this.driver.deleteFolder(this.container, full.replace(/\/{2,}/g, '/'), force, false); } catch (e) { entry.error = { message: (e as Error).message }; }
        out.push(entry);
      }
    }
    return cleanResources(out);
  }
}

/** FileUtilities::importUrlFileToTemp: descarga un archivo por URL. */
export async function importUrl(url: string): Promise<{ content: Buffer; name: string; type: string }> {
  let res: Response;
  try { res = await fetch(url); } catch (e) {
    throw new InternalServerErrorException(`Failed to import file from url '${url}'. ${(e as Error).message}`);
  }
  if (!res.ok) throw new InternalServerErrorException(`Failed to import file from url '${url}'. Status ${res.status}.`);
  const content = Buffer.from(await res.arrayBuffer());
  const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'file');
  return { content, name, type: (res.headers.get('content-type') ?? '').split(';')[0] };
}

