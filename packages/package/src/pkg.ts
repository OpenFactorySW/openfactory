import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import {
  BadRequestException, InternalServerErrorException, ServiceTypeGroups, nowString, type HandlerContext, type Row,
} from '@openfactory/core';
import { getFileService } from '@openfactory/file';
import { readZip, writeZip } from './zip.ts';

/** Versión de DreamFactory con la que son compatibles los paquetes (df_version del manifiesto). */
export const DF_COMPAT_VERSION = '2.14.2';
export const PACKAGE_VERSION = '0.1';
export const FILE_EXTENSION = 'zip';
const PASSWORD_LENGTH = 6;

export interface UploadedPackage { name: string; type: string; data: Buffer }

/** Package de df-core: el manifiesto y el zip de un paquete, para exportar o importar. */
export class Package {
  manifest: Row = {};
  storageItems: Record<string, unknown> = {};
  nonStorageItems: Record<string, unknown> = {};
  /** Entradas del zip (importación) o las que se van agregando (exportación). */
  entries = new Map<string, Uint8Array>();
  private password: string | null = null;

  private constructor(private ctx: HandlerContext) {}

  /** Exportación: el manifiesto viene en la petición. */
  static async fromManifest(ctx: HandlerContext, manifest: Row): Promise<Package> {
    const p = new Package(ctx);
    p.manifest = manifest ?? {};
    await p.setManifestItems();
    return p;
  }

  /** Importación desde un archivo subido o una URL. */
  static async fromFile(ctx: HandlerContext, file: UploadedPackage | string, password: string | null): Promise<Package> {
    const p = new Package(ctx);
    p.password = password;
    let data: Uint8Array;
    if (typeof file === 'string') {
      const ext = extension(file);
      if (ext !== FILE_EXTENSION) throw new BadRequestException(`Only package files ending with '${FILE_EXTENSION}' are allowed for import.`);
      try {
        const res = await fetch(file);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = new Uint8Array(await res.arrayBuffer());
      } catch (e) {
        throw new InternalServerErrorException(`Failed to import package from ${file}. ${(e as Error).message}`);
      }
    } else {
      if (!['application/zip', 'application/x-zip-compressed'].includes(file.type)) {
        // isUploadedFile falla y el arreglo se toma como manifiesto vacío.
        throw new InternalServerErrorException('No items found in package manifest.');
      }
      data = new Uint8Array(file.data);
    }
    p.entries = await readZip(data, password);
    const raw = p.entries.get('package.json');
    if (!raw) throw new BadRequestException('Cannot read package manifest. A valid password is required if this is a secured package.');
    try { p.manifest = JSON.parse(Buffer.from(raw).toString('utf8')) as Row; } catch {
      throw new InternalServerErrorException('Invalid package supplied.');
    }
    p.getPassword();
    if (!('version' in p.manifest) || !('df_version' in p.manifest)) throw new InternalServerErrorException('Invalid package supplied.');
    await p.setManifestItems();
    return p;
  }

  getManifestHeader(): Row {
    return { version: PACKAGE_VERSION, df_version: DF_COMPAT_VERSION, secured: this.isSecured(), description: '', created_date: nowString() };
  }

  getExportStorageService(def: string): string | Promise<string | undefined> {
    const storage = this.manifest.storage;
    if (storage && typeof storage === 'object') {
      const name = (storage as Row).name ?? (storage as Row).id ?? def;
      if (typeof name === 'number' || /^\d+$/.test(String(name))) return this.ctx.platform.services.getServiceNameById(Number(name));
      return String(name);
    }
    return storage ? String(storage) : def;
  }

  getExportStorageFolder(def: string): string {
    const s = (this.manifest.storage ?? {}) as Row;
    const folder = typeof s === 'object' ? (s.folder ?? s.path ?? def) : def;
    return folder ? String(folder) : def;
  }

  getExportFilename(): string {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const def = `${hostname()}_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`;
    const s = (this.manifest.storage ?? {}) as Row;
    let filename = String((typeof s === 'object' ? (s.filename ?? s.file) : null) ?? def) || def;
    if (!filename.includes(FILE_EXTENSION)) filename += `.${FILE_EXTENSION}`;
    return filename;
  }

  isSecured(): boolean { return toPhpBool(this.manifest.secured); }

  getPassword(): string | null {
    const password = (this.manifest.password as string | undefined) ?? this.password;
    if (this.isSecured()) {
      if (!password) throw new BadRequestException('Password is required for secured package.');
      if (String(password).length < PASSWORD_LENGTH) {
        throw new BadRequestException(`Password must be at least ${PASSWORD_LENGTH} characters long for secured package.`);
      }
    }
    return password ? String(password) : null;
  }

  getServices(): Record<string, unknown> { return { ...this.nonStorageItems, ...this.storageItems }; }

  async isFileService(name: string, resources: unknown): Promise<boolean> {
    const type = await this.ctx.platform.services.getServiceTypeByName(name.toLowerCase());
    if (type) return this.ctx.platform.services.getServiceType(type)?.group === ServiceTypeGroups.FILE;
    if (resources) {
      const list = typeof resources === 'string' ? resources.split(',') : Array.isArray(resources) ? resources : Object.values(resources as Row);
      for (const r of list) {
        if (typeof r === 'string' && this.entries.has(`${name}/${r.replace(/\/+$/, '')}/${md5(r)}.${FILE_EXTENSION}`)) return true;
      }
    }
    return false;
  }

  private async setManifestItems(): Promise<void> {
    const m = this.manifest;
    if (!m || !Object.keys(m).length) return;
    if (m.service && typeof m.service === 'object' && !Array.isArray(m.service)) {
      for (const [item, value] of Object.entries(m.service as Row)) {
        if (await this.isFileService(item, value)) this.storageItems[item] = value;
        else this.nonStorageItems[item] = value;
      }
    }
    if (!Object.keys(this.getServices()).length) throw new InternalServerErrorException('No items found in package manifest.');
  }

  // ------------------------------------------------------------ zip

  getResourceFromZip(file: string): unknown {
    const raw = this.entries.get(file);
    if (!raw) return [];
    try { return JSON.parse(Buffer.from(raw).toString('utf8')); } catch { return null; }
  }

  zipContent(name: string, content: Uint8Array | string): void {
    this.entries.set(name, typeof content === 'string' ? new Uint8Array(Buffer.from(content)) : content);
  }

  /** json_encode($x, JSON_UNESCAPED_SLASHES): sin escapar "/" pero con \uXXXX para no ASCII. */
  zipJson(name: string, value: unknown): void { this.zipContent(name, phpJson(value)); }

  /** saveZipFile: guarda el zip en el servicio de almacenamiento y devuelve su URL. */
  async saveZipFile(storageService: string, storageFolder: string, baseUrl: string): Promise<string> {
    const filename = this.getExportFilename();
    try {
      // package.json va primero, como lo agrega Exporter::export.
      const files = [...this.entries.entries()];
      const data = await writeZip(files, this.isSecured() ? this.getPassword() : null);
      const fs = await getFileService(this.ctx, storageService);
      try {
        const folder = storageFolder.replace(/\/+$/, '');
        if (!(await fs.driver.folderExists(fs.container, `${folder}/`))) await fs.driver.createFolder(fs.container, `${folder}/`, undefined, false);
        await fs.driver.writeFile(fs.container, `${folder}/${filename}`, Buffer.from(data), false);
      } finally { await fs.driver.close?.().catch(() => undefined); }
      return `${baseUrl}/api/v2/${storageService}/${storageFolder}/${filename}`;
    } catch (e) {
      throw new InternalServerErrorException(`Failed to save the exported package using storage service ${storageService}. ${(e as Error).message}`);
    }
  }
}

export function extension(path: string): string {
  const base = path.split('?')[0].split('/').pop() ?? '';
  const i = base.lastIndexOf('.');
  return i === -1 ? '' : base.slice(i + 1).toLowerCase();
}

export function toPhpBool(v: unknown): boolean {
  if (typeof v === 'string') return !['', '0', 'false'].includes(v.toLowerCase());
  return !!v;
}

export function md5(s: string): string { return createHash('md5').update(s).digest('hex'); }

/** json_encode con JSON_UNESCAPED_SLASHES. */
export function phpJson(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}
