import {
  BadRequestException, InternalServerErrorException, NotFoundException, NotImplementedException, type Row,
} from '@openfactory/core';
import { contentType, fileExtension, fixFolderPath, getNameFromPath, getParentFolder, httpDate } from '../util.ts';
import type { FileDriver, FileStream } from './types.ts';

export interface TreeEntry {
  path: string; type: 'dir' | 'file'; size?: number; mtime?: Date | null;
  /** Metadatos propios del adaptador que flysystem deja pasar (WebDAV: mimetype y tamaño como texto). */
  meta?: Row;
}

/** Operaciones básicas de un sistema de archivos remoto con carpetas reales (FTP, SFTP, WebDAV). */
export interface TreeAdapter {
  stat(path: string): Promise<TreeEntry | null>;
  /** Hijos directos de una carpeta, con rutas relativas a la raíz y sin "/" final. */
  list(dir: string): Promise<TreeEntry[]>;
  mkdir(path: string): Promise<void>;
  read(path: string): Promise<Buffer>;
  write(path: string, data: Buffer): Promise<void>;
  remove(path: string): Promise<void>;
  rmdir(path: string): Promise<void>;
  close?(): Promise<void>;
}

function bytes(a: string, b: string): number { return Buffer.compare(Buffer.from(a), Buffer.from(b)); }

/** BaseFlysystem de df-file: FTP, SFTP y WebDAV con la misma forma de respuesta que el local. */
export class TreeFileSystem implements FileDriver {
  readonly zipWithFullPath = true;
  constructor(protected a: TreeAdapter) {}

  close(): Promise<void> { return this.a.close?.() ?? Promise.resolve(); }

  private clean(p: string): string { return p.replace(/^\/+/, '').replace(/\/+$/, ''); }

  async folderExists(_c: string, path: string): Promise<boolean> {
    const p = this.clean(path);
    if (!p) return true;
    return (await this.a.stat(p))?.type === 'dir';
  }

  private entry(e: TreeEntry, localizer: string): Row {
    if (e.type === 'dir') {
      return { path: `${e.path}/`, last_modified: e.mtime ? httpDate(e.mtime) : null, name: e.path.slice(localizer.length).replace(/^\/+|\/+$/g, ''), type: 'folder' };
    }
    return {
      path: e.path, content_type: contentType(fileExtension(e.path)), last_modified: httpDate(e.mtime ?? 0),
      content_length: e.size ?? 0, name: e.path.slice(localizer.length).replace(/^\/+|\/+$/g, ''), type: 'file',
      ...(e.meta ?? {}),
    };
  }

  private async walk(dir: string, recursive: boolean): Promise<TreeEntry[]> {
    const items = (await this.a.list(dir)).sort((x, y) => bytes(x.path, y.path));
    const out: TreeEntry[] = [];
    for (const it of items) {
      out.push(it);
      if (recursive && it.type === 'dir') out.push(...(await this.walk(it.path, true)));
    }
    return out;
  }

  async getFolder(c: string, path: string, includeFiles: boolean, includeFolders: boolean, fullTree: boolean): Promise<Row[]> {
    const p = this.clean(path);
    if (!(await this.folderExists(c, p))) throw new NotFoundException(`Folder '${fixFolderPath(p)}' does not exist in storage.`);
    const localizer = p ? `${p}/` : '';
    const out: Row[] = [];
    for (const e of await this.walk(p, fullTree)) {
      if (e.type === 'dir' ? includeFolders : includeFiles) out.push(this.entry(e, localizer));
    }
    return out;
  }

  async getFolderProperties(_c: string, path: string): Promise<Row> {
    const p = this.clean(path);
    const st = p ? await this.a.stat(p) : { path: '', type: 'dir' as const };
    if (!st) throw new NotFoundException(`Specified folder '${p}' not found.`);
    if (st.type !== 'dir') throw new InternalServerErrorException('Fatal error. Invalid folder path provided.');
    return { path: fixFolderPath(p), name: getNameFromPath(p), last_modified: st.mtime ? httpDate(st.mtime) : null };
  }

  async createFolder(c: string, path: string, _props?: unknown, checkExist = true): Promise<void> {
    if (!path) throw new BadRequestException('Invalid empty path.');
    const p = this.clean(path);
    if (await this.folderExists(c, p)) {
      if (checkExist) throw new BadRequestException(`Folder '${path}' already exists.`);
      return;
    }
    try { await this.a.mkdir(p); } catch (e) {
      throw new InternalServerErrorException(`Failed to create folder '${p}'. ${(e as Error).message}`);
    }
  }

  async copyFolder(c: string, dest: string, srcC: string, src: string, checkExist: boolean): Promise<void> {
    const s = this.clean(src);
    const d = this.clean(dest);
    if (!(await this.folderExists(srcC, s))) throw new NotFoundException(`Folder '${s}' does not exist.`);
    if ((await this.folderExists(c, d)) && checkExist) throw new BadRequestException(`Folder '${d}' already exists.`);
    const parent = getParentFolder(d);
    if (parent && !(await this.folderExists(c, parent))) throw new NotFoundException(`Folder '${parent}' does not exist.`);
    await this.copyTree(s, d);
  }

  private async copyTree(src: string, dst: string): Promise<void> {
    const st = await this.a.stat(src);
    if (st?.type === 'dir') {
      if (!(await this.a.stat(dst))) await this.a.mkdir(dst);
      for (const e of await this.a.list(src)) await this.copyTree(e.path, `${dst}/${getNameFromPath(e.path)}`);
    } else if (st?.type === 'file') {
      await this.a.write(dst, await this.a.read(src));
    }
  }

  async updateContainerProperties(): Promise<void> {
    throw new NotImplementedException('Updating container properties is not applicable for current file system.');
  }

  async updateFolderProperties(): Promise<void> {
    throw new NotImplementedException('Updating folder properties is not applicable for current file system.');
  }

  private async deleteTree(path: string, deleteSelf: boolean): Promise<void> {
    const st = await this.a.stat(path);
    if (st?.type === 'dir') {
      for (const e of await this.a.list(path)) await this.deleteTree(e.path, true);
      if (deleteSelf) await this.a.rmdir(path);
    } else if (st?.type === 'file') await this.a.remove(path);
  }

  async deleteFolder(c: string, path: string, force: boolean, contentOnly: boolean): Promise<void> {
    const p = this.clean(path);
    if (!(await this.folderExists(c, p))) throw new NotFoundException(`Folder '${path}' does not exist.`);
    if (force) return this.deleteTree(p, !contentOnly);
    if ((await this.a.list(p)).length) throw new InternalServerErrorException('Directory not empty, can not delete without force option.');
    try { await this.a.rmdir(p); } catch {
      throw new InternalServerErrorException(`Failed to delete folder '${p}'`);
    }
  }

  async fileExists(_c: string, path: string): Promise<boolean> {
    if (!path || path.endsWith('/')) return false;
    return (await this.a.stat(this.clean(path)))?.type === 'file';
  }

  async getFileContent(c: string, path: string): Promise<Buffer> {
    if (!(await this.fileExists(c, path))) throw new NotFoundException(`File '${path}' does not exist in storage.`);
    return this.a.read(this.clean(path));
  }

  async getFileProperties(_c: string, path: string, includeContent: boolean, base64: boolean): Promise<Row> {
    const p = this.clean(path);
    const st = await this.a.stat(p);
    if (!st || st.type !== 'file') throw new NotFoundException(`Specified file '${p}' does not exist.`);
    const out: Row = {
      path: p, name: getNameFromPath(p), last_modified: httpDate(st.mtime ?? 0),
      content_type: contentType(fileExtension(p)), content_length: st.size ?? 0, ...(st.meta ?? {}),
    };
    if (includeContent) {
      const data = await this.a.read(p);
      out.content = base64 ? data.toString('base64') : data.toString('utf8');
    }
    return out;
  }

  async updateFileProperties(): Promise<void> {
    throw new NotImplementedException('Updating file properties is not applicable for current file system.');
  }

  async writeFile(c: string, path: string, content: Buffer, checkExist: boolean): Promise<void> {
    if ((await this.fileExists(c, path)) && checkExist) throw new InternalServerErrorException(`File '${path}' already exists.`);
    const parent = getParentFolder(path);
    if (parent && !(await this.folderExists(c, parent))) throw new NotFoundException(`Folder '${parent}' does not exist.`);
    try { await this.a.write(this.clean(path), content); } catch (e) {
      throw new InternalServerErrorException(`Failed to create file. ${(e as Error).message}`);
    }
  }

  async copyFile(c: string, dest: string, srcC: string, src: string, checkExist: boolean): Promise<void> {
    if (!(await this.fileExists(srcC, src))) throw new NotFoundException(`File '${src}' does not exist.`);
    if ((await this.fileExists(c, dest)) && checkExist) throw new BadRequestException(`File '${dest}' already exists.`);
    const parent = getParentFolder(dest);
    if (parent && !(await this.folderExists(c, parent))) throw new NotFoundException(`Folder '${parent}' does not exist.`);
    await this.a.write(this.clean(dest), await this.a.read(this.clean(src)));
  }

  async deleteFile(c: string, path: string, noCheck: boolean): Promise<void> {
    if (!noCheck && !(await this.fileExists(c, path))) throw new NotFoundException(`File '${path}' was not found.`);
    try { await this.a.remove(this.clean(path)); } catch {
      throw new InternalServerErrorException('Failed to delete file.');
    }
  }

  async streamFile(c: string, path: string): Promise<FileStream> {
    const p = this.clean(path);
    const st = await this.a.stat(p);
    if (!st || st.type !== 'file') throw new NotFoundException(`The specified file '${path}' was not found in storage.`);
    const data = await this.a.read(p);
    return { body: data, size: data.length, contentType: contentType(fileExtension(p)), lastModified: st.mtime ?? null };
  }
}
