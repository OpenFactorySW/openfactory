import { createReadStream } from 'node:fs';
import { copyFile, cp, mkdir, readdir, readFile, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import {
  BadRequestException, InternalServerErrorException, NotFoundException, NotImplementedException, PlainException, type Row,
} from '@openfactory/core';
import { contentType, fileExtension, fixFolderPath, getNameFromPath, getParentFolder, httpDate, phpBasename } from '../util.ts';
import type { FileDriver, FileStream } from './types.ts';

/** Compara como scandir de PHP (orden de bytes). */
function byteCompare(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

async function isDir(p: string): Promise<boolean> {
  try { return (await stat(p)).isDirectory(); } catch { return false; }
}
async function isFile(p: string): Promise<boolean> {
  try { return (await stat(p)).isFile(); } catch { return false; }
}

/** LocalFileSystem de df-file: una carpeta del disco como raíz. */
export class LocalFileSystem implements FileDriver {
  readonly zipWithFullPath = true;
  constructor(readonly root: string) {
    if (!root) throw new InternalServerErrorException('Invalid root supplied for local file system.');
  }

  /** Ruta absoluta dentro de la raíz; no permite salir de ella con "..". */
  full(path: string): string {
    const rel = (path ?? '').replace(/^\/+/, '');
    const abs = resolve(this.root, rel);
    const root = resolve(this.root);
    if (abs !== root && !abs.startsWith(root + sep)) throw new BadRequestException(`Invalid path '${path}'.`);
    return rel.endsWith('/') ? abs + sep : abs;
  }

  async folderExists(_c: string, path: string): Promise<boolean> {
    return isDir(this.full(fixFolderPath(path)));
  }

  private async listTree(prefix: string, recursive: boolean): Promise<Row[]> {
    const dir = this.full(prefix);
    if (!(await isDir(dir))) throw new NotFoundException(`Folder '${prefix}' does not exist in storage.`);
    const names = (await readdir(dir)).sort(byteCompare);
    const out: Row[] = [];
    for (const name of names) {
      const key = join(dir, name);
      const local = prefix + name;
      let st;
      try { st = await stat(key); } catch { continue; }
      if (st.isDirectory()) {
        out.push({ path: `${local}/`, last_modified: httpDate(st.mtime) });
        if (recursive) out.push(...(await this.listTree(`${local}/`, true)));
      } else if (st.isFile()) {
        out.push({
          path: local, content_type: contentType(fileExtension(name)),
          last_modified: httpDate(st.mtime), content_length: st.size,
        });
      }
    }
    return out;
  }

  async getFolder(_c: string, path: string, includeFiles: boolean, includeFolders: boolean, fullTree: boolean): Promise<Row[]> {
    const p = fixFolderPath(path);
    const resources: Row[] = [];
    if (!(await isDir(this.root))) {
      if (p) throw new NotFoundException(`Folder '${p}' does not exist in storage.`);
      return resources;
    }
    for (const data of await this.listTree(p, fullTree)) {
      const full = String(data.path);
      const entry: Row = { ...data, name: full.slice(p.length).replace(/\/+$/, '') };
      if (full.endsWith('/')) {
        if (includeFolders) resources.push({ ...entry, type: 'folder' });
      } else if (includeFiles) resources.push({ ...entry, type: 'file' });
    }
    // Mismo orden de claves que DreamFactory: path, (content_type), last_modified, (content_length), name, type.
    return resources;
  }

  async getFolderProperties(_c: string, path: string): Promise<Row> {
    const p = fixFolderPath(path);
    const out: Row = { name: phpBasename(p), path: p };
    try { out.last_modified = httpDate((await stat(this.full(p))).mtime); } catch { out.last_modified = httpDate(0); }
    return out;
  }

  async createFolder(c: string, path: string, _props?: unknown, checkExist = true): Promise<void> {
    if (!path) throw new BadRequestException('Invalid empty path.');
    const p = fixFolderPath(path);
    if (await this.folderExists(c, p)) {
      if (checkExist) throw new BadRequestException(`Folder '${p}' already exists.`);
      return;
    }
    await mkdir(this.root, { recursive: true });
    try { await mkdir(this.full(p), { recursive: true }); } catch {
      throw new InternalServerErrorException(`Failed to create folder: ${p}`);
    }
  }

  async copyFolder(c: string, dest: string, srcC: string, src: string, checkExist: boolean): Promise<void> {
    if (!(await this.folderExists(srcC, src))) throw new NotFoundException(`Folder '${src}' does not exist.`);
    if ((await this.folderExists(c, dest)) && checkExist) throw new BadRequestException(`Folder '${dest}' already exists.`);
    const parent = getParentFolder(dest);
    if (parent && !(await this.folderExists(c, parent))) throw new NotFoundException(`Folder '${parent}' does not exist.`);
    await cp(this.full(fixFolderPath(src)), this.full(fixFolderPath(dest)), { recursive: true });
  }

  async updateContainerProperties(): Promise<void> {
    throw new NotImplementedException('Updating container properties is not implemented for current file system.');
  }

  async updateFolderProperties(): Promise<void> {
    throw new NotImplementedException('Updating folder properties is not implemented for current file system.');
  }

  /** FileUtilities::deleteTree. */
  private async deleteTree(dir: string, force: boolean, deleteSelf: boolean): Promise<void> {
    if (!(await isDir(dir))) return;
    const files = await readdir(dir);
    if (files.length && !force) throw new PlainException('Directory not empty, can not delete without force option.');
    for (const f of files) {
      const p = join(dir, f);
      if (await isDir(p)) await this.deleteTree(p, force, true);
      else await unlink(p).catch(() => undefined);
    }
    if (deleteSelf) await rmdir(dir);
  }

  async deleteFolder(_c: string, path: string, force: boolean, contentOnly: boolean): Promise<void> {
    await this.deleteTree(this.full(fixFolderPath(path)), force, !contentOnly);
  }

  async fileExists(_c: string, path: string): Promise<boolean> {
    if (!path || path.endsWith('/')) return false;
    return isFile(this.full(path));
  }

  async getFileContent(c: string, path: string): Promise<Buffer> {
    if (!(await this.fileExists(c, path))) throw new NotFoundException(`File '${path}' does not exist in storage.`);
    return readFile(this.full(path));
  }

  async getFileProperties(c: string, path: string, includeContent: boolean, base64: boolean): Promise<Row> {
    if (!(await this.fileExists(c, path))) throw new NotFoundException(`File '${path}' does not exist in storage.`);
    const file = this.full(path);
    const st = await stat(file);
    const data: Row = {
      path, name: getNameFromPath(path), content_type: contentType(fileExtension(file)),
      last_modified: httpDate(st.mtime), content_length: st.size,
    };
    if (includeContent) {
      const buf = await readFile(file);
      data.content = base64 ? buf.toString('base64') : buf.toString('utf8');
    }
    return data;
  }

  async updateFileProperties(): Promise<void> {
    throw new NotImplementedException('Updating file properties is not implemented for current file system.');
  }

  async writeFile(c: string, path: string, content: Buffer, checkExist: boolean): Promise<void> {
    if ((await this.fileExists(c, path)) && checkExist) throw new InternalServerErrorException(`File '${path}' already exists.`);
    const parent = getParentFolder(path);
    if (parent && !(await this.folderExists(c, parent))) throw new NotFoundException(`Folder '${parent}' does not exist.`);
    await mkdir(this.root, { recursive: true });
    try { await writeFile(this.full(path), content); } catch {
      throw new InternalServerErrorException('Failed to create file.');
    }
  }

  async copyFile(c: string, dest: string, srcC: string, src: string, checkExist: boolean): Promise<void> {
    if (!(await this.fileExists(srcC, src))) throw new NotFoundException(`File '${src}' does not exist.`);
    if ((await this.fileExists(c, dest)) && checkExist) throw new BadRequestException(`File '${dest}' already exists.`);
    const parent = getParentFolder(dest);
    if (parent && !(await this.folderExists(c, parent))) throw new NotFoundException(`Folder '${parent}' does not exist.`);
    try { await copyFile(this.full(src), this.full(dest)); } catch {
      throw new InternalServerErrorException('Failed to copy file.');
    }
  }

  async deleteFile(c: string, path: string, noCheck: boolean): Promise<void> {
    if (!noCheck && !(await this.fileExists(c, path))) throw new NotFoundException(`File '${path}' was not found.`);
    try { await rm(this.full(path)); } catch {
      throw new InternalServerErrorException('Failed to delete file.');
    }
  }

  async streamFile(c: string, path: string): Promise<FileStream> {
    if (!(await this.fileExists(c, path))) throw new NotFoundException(`The specified file '${path}' was not found in storage.`);
    const file = this.full(path);
    const st = await stat(file);
    return { body: createReadStream(file), size: st.size, contentType: contentType(fileExtension(file)), lastModified: st.mtime };
  }
}
