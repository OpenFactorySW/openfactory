import {
  BadRequestException, InternalServerErrorException, NotFoundException, type Row,
} from '@openfactory/core';
import { contentType, fileExtension, fixFolderPath, getNameFromPath, getParentFolder } from '../util.ts';
import type { FileDriver, FileStream } from './types.ts';

/** Operaciones de un almacenamiento de objetos (S3, Azure Blob): las carpetas son objetos "ruta/". */
export interface BlobStore {
  containerExists(container: string): Promise<boolean>;
  createContainer(container: string): Promise<void>;
  /** Objetos bajo prefix; con delimiter "/" solo el primer nivel (los prefijos comunes cuentan como carpetas). */
  listBlobs(container: string, prefix: string, delimiter: string): Promise<Row[]>;
  blobExists(container: string, name: string): Promise<boolean>;
  getBlobProperties(container: string, name: string): Promise<Row>;
  getBlobData(container: string, name: string): Promise<Buffer>;
  putBlobData(container: string, name: string, data: Buffer, type?: string): Promise<void>;
  copyBlob(container: string, name: string, srcContainer: string, srcName: string): Promise<void>;
  deleteBlob(container: string, name: string, noCheck?: boolean): Promise<void>;
  streamBlob(container: string, name: string): Promise<FileStream>;
}

/** RemoteFileSystem de df-file sobre un BlobStore. */
export class RemoteFileSystem implements FileDriver {
  readonly zipWithFullPath = false;
  constructor(protected store: BlobStore) {}

  private async checkContainerForWrite(c: string): Promise<void> {
    if (!(await this.store.containerExists(c))) await this.store.createContainer(c);
  }

  async folderExists(c: string, path: string): Promise<boolean> {
    const p = fixFolderPath(path);
    if (!(await this.store.containerExists(c))) return false;
    if (!p) return true;
    if (await this.store.blobExists(c, p)) return true;
    // Carpetas implícitas (objetos con ese prefijo sin el objeto "carpeta/").
    return (await this.store.listBlobs(c, p, '/')).length > 0;
  }

  async getFolder(c: string, path: string, includeFiles: boolean, includeFolders: boolean, fullTree: boolean): Promise<Row[]> {
    const p = fixFolderPath(path);
    const resources: Row[] = [];
    if (await this.store.containerExists(c)) {
      if (p && !(await this.folderExists(c, p))) throw new NotFoundException(`Folder '${p}' does not exist in storage.`);
      for (const data of await this.store.listBlobs(c, p, fullTree ? '' : '/')) {
        const full = String(data.name);
        const entry: Row = { ...data, path: full, name: full.slice(p.length).replace(/\/+$/, '') };
        if (full.endsWith('/')) { if (includeFolders) resources.push({ ...entry, type: 'folder' }); }
        else if (includeFiles) resources.push({ ...entry, type: 'file' });
      }
    } else if (p) throw new NotFoundException(`Folder '${p}' does not exist in storage.`);
    return resources;
  }

  async getFolderProperties(c: string, path: string): Promise<Row> {
    const p = fixFolderPath(path);
    let out: Row = { name: getNameFromPath(p), path: p };
    if ((await this.store.containerExists(c)) && (await this.store.blobExists(c, p))) {
      out = { ...(await this.store.getBlobProperties(c, p)), ...out };
    }
    return out;
  }

  async createFolder(c: string, path: string, props?: unknown, checkExist = true): Promise<void> {
    if (!path) throw new BadRequestException('Invalid empty path.');
    const p = fixFolderPath(path);
    if (await this.folderExists(c, p)) {
      if (checkExist) throw new BadRequestException(`Folder '${p}' already exists.`);
      return;
    }
    const parent = getParentFolder(p);
    if (parent && !(await this.folderExists(c, parent))) {
      if (checkExist) throw new NotFoundException(`Folder '${parent}' does not exist.`);
      await this.createFolder(c, parent, props, false);
    }
    await this.checkContainerForWrite(c);
    const body = props && typeof props === 'object' && Object.keys(props).length ? JSON.stringify(props) : '';
    await this.store.putBlobData(c, p, Buffer.from(body));
  }

  async copyFolder(c: string, dest: string, srcC: string, src: string, checkExist: boolean): Promise<void> {
    const s = fixFolderPath(src);
    const d = fixFolderPath(dest);
    if (!(await this.folderExists(srcC, s))) throw new NotFoundException(`Folder '${src}' does not exist.`);
    if ((await this.folderExists(c, d)) && checkExist) throw new BadRequestException(`Folder '${dest}' already exists.`);
    const parent = getParentFolder(d);
    if (parent && !(await this.folderExists(c, parent))) throw new NotFoundException(`Folder '${parent}' does not exist.`);
    await this.checkContainerForWrite(c);
    if (await this.store.blobExists(srcC, s)) await this.store.copyBlob(c, d, srcC, s);
    else await this.store.putBlobData(c, d, Buffer.alloc(0));
    for (const blob of await this.store.listBlobs(srcC, s, '')) {
      const name = String(blob.name);
      if (name.toLowerCase() === s.toLowerCase()) continue;
      await this.store.copyBlob(c, d + name.slice(s.length), srcC, name);
    }
  }

  async updateContainerProperties(): Promise<void> { /* sin propiedades editables */ }

  async updateFolderProperties(c: string, path: string, props: unknown): Promise<void> {
    const p = fixFolderPath(path);
    if (!(await this.folderExists(c, p))) throw new NotFoundException(`Folder '${p}' does not exist.`);
    await this.store.putBlobData(c, p, Buffer.from(JSON.stringify(props ?? {})));
  }

  async deleteFolder(c: string, path: string, force: boolean, contentOnly: boolean): Promise<void> {
    const p = path.replace(/\/+$/, '') + '/';
    const blobs = await this.store.listBlobs(c, p, '');
    const others = blobs.filter((b) => String(b.name).toLowerCase() !== p.toLowerCase());
    if (others.length) {
      if (!force) throw new BadRequestException(`Folder '${p}' contains other files or folders.`);
      for (const b of others) await this.store.deleteBlob(c, String(b.name), true);
    }
    if (!contentOnly) await this.store.deleteBlob(c, p, true);
  }

  async fileExists(c: string, path: string): Promise<boolean> {
    if (!path || path.endsWith('/')) return false;
    return (await this.store.containerExists(c)) && this.store.blobExists(c, path);
  }

  async getFileContent(c: string, path: string): Promise<Buffer> {
    if (!(await this.fileExists(c, path))) throw new NotFoundException(`File '${path}' does not exist in storage.`);
    return this.store.getBlobData(c, path);
  }

  async getFileProperties(c: string, path: string, includeContent: boolean, base64: boolean): Promise<Row> {
    if (!(await this.fileExists(c, path))) throw new NotFoundException(`File '${path}' does not exist in storage.`);
    const blob: Row = { ...(await this.store.getBlobProperties(c, path)), path, name: getNameFromPath(path) };
    if (includeContent) {
      const data = await this.store.getBlobData(c, path);
      blob.content = base64 ? data.toString('base64') : data.toString('utf8');
    }
    return blob;
  }

  async updateFileProperties(c: string, path: string, props: unknown): Promise<void> {
    if (!(await this.fileExists(c, path))) throw new NotFoundException(`Folder '${path}' does not exist.`);
    await this.store.putBlobData(c, path, Buffer.from(JSON.stringify(props ?? {})));
  }

  async writeFile(c: string, path: string, content: Buffer, checkExist: boolean): Promise<void> {
    if ((await this.fileExists(c, path)) && checkExist) throw new BadRequestException(`File '${path}' already exists.`);
    const parent = getParentFolder(path);
    if (parent && !(await this.folderExists(c, parent))) throw new NotFoundException(`Folder '${parent}' does not exist.`);
    await this.checkContainerForWrite(c);
    await this.store.putBlobData(c, path, content, contentType(fileExtension(path), content));
  }

  async copyFile(c: string, dest: string, srcC: string, src: string, checkExist: boolean): Promise<void> {
    if (!(await this.fileExists(srcC, src))) throw new NotFoundException(`File '${src}' does not exist.`);
    if ((await this.fileExists(c, dest)) && checkExist) throw new BadRequestException(`File '${dest}' already exists.`);
    const parent = getParentFolder(dest);
    if (parent && !(await this.folderExists(c, parent))) throw new NotFoundException(`Folder '${parent}' does not exist.`);
    await this.checkContainerForWrite(c);
    await this.store.copyBlob(c, dest, srcC, src);
  }

  async deleteFile(c: string, path: string, noCheck: boolean): Promise<void> {
    if (!noCheck && !(await this.fileExists(c, path))) throw new NotFoundException(`File '${path}' was not found.`);
    await this.store.deleteBlob(c, path, true);
  }

  async streamFile(c: string, path: string): Promise<FileStream> {
    if (!(await this.fileExists(c, path))) throw new NotFoundException(`The specified file '${path}' was not found in storage.`);
    try { return await this.store.streamBlob(c, path); } catch (e) {
      throw new InternalServerErrorException(`Failed to stream blob: ${(e as Error).message}`);
    }
  }
}
