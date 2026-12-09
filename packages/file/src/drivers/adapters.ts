import { PassThrough, Readable } from 'node:stream';
import { posix } from 'node:path';
import { InternalServerErrorException, type Row } from '@openfactory/core';
import type { TreeAdapter, TreeEntry } from './tree.ts';

/** Ruta en el servidor: raíz configurada (container) + ruta relativa. */
function joinRoot(root: string, path: string): string {
  const r = root ? root.replace(/\/+$/, '') : '';
  const p = path.replace(/^\/+/, '');
  if (!r) return p ? `/${p}` : '/';
  return p ? `${r}/${p}` : r || '/';
}

async function streamToBuffer(s: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of s) chunks.push(Buffer.from(c as Buffer));
  return Buffer.concat(chunks);
}

// ------------------------------------------------------------------ FTP

export class FtpAdapter implements TreeAdapter {
  private client: import('basic-ftp').Client | null = null;
  constructor(private cfg: Row, private root: string) {}

  private async c(): Promise<import('basic-ftp').Client> {
    if (this.client && !this.client.closed) return this.client;
    const { Client } = await import('basic-ftp');
    const client = new Client(Number(this.cfg.timeout ?? 90) * 1000);
    try {
      await client.access({
        host: String(this.cfg.host ?? ''), port: Number(this.cfg.port ?? 21),
        user: this.cfg.username ? String(this.cfg.username) : undefined,
        password: this.cfg.password ? String(this.cfg.password) : undefined,
        secure: !!this.cfg.ssl,
      });
    } catch (e) {
      throw new InternalServerErrorException(`Could not connect to host: ${this.cfg.host}, port:${this.cfg.port}. ${(e as Error).message}`);
    }
    this.client = client;
    return client;
  }

  private full(p: string): string { return joinRoot(this.root, p); }

  async stat(path: string): Promise<TreeEntry | null> {
    const c = await this.c();
    const parent = posix.dirname(this.full(path));
    const name = posix.basename(path);
    try {
      const list = await c.list(parent);
      const it = list.find((x) => x.name === name);
      if (!it) return null;
      return { path, type: it.isDirectory ? 'dir' : 'file', size: it.size, mtime: it.modifiedAt ?? null };
    } catch { return null; }
  }

  async list(dir: string): Promise<TreeEntry[]> {
    const c = await this.c();
    const items = await c.list(this.full(dir));
    return items.filter((i) => i.name !== '.' && i.name !== '..').map((i) => ({
      path: dir ? `${dir}/${i.name}` : i.name, type: i.isDirectory ? 'dir' : 'file', size: i.size, mtime: i.modifiedAt ?? null,
    }));
  }

  async mkdir(path: string): Promise<void> {
    const c = await this.c();
    await c.ensureDir(this.full(path));
    await c.cd('/');
  }

  async read(path: string): Promise<Buffer> {
    const c = await this.c();
    const out = new PassThrough();
    const p = streamToBuffer(out);
    await c.downloadTo(out, this.full(path));
    return p;
  }

  async write(path: string, data: Buffer): Promise<void> {
    const c = await this.c();
    await c.uploadFrom(Readable.from(data), this.full(path));
  }

  async remove(path: string): Promise<void> { await (await this.c()).remove(this.full(path)); }
  async rmdir(path: string): Promise<void> { await (await this.c()).send(`RMD ${this.full(path)}`); }
  async close(): Promise<void> { this.client?.close(); this.client = null; }
}

// ------------------------------------------------------------------ SFTP

export class SftpAdapter implements TreeAdapter {
  private client: import('ssh2-sftp-client') | null = null;
  constructor(private cfg: Row, private root: string) {}

  private async c(): Promise<import('ssh2-sftp-client')> {
    if (this.client) return this.client;
    const { default: SftpClient } = await import('ssh2-sftp-client');
    const client = new SftpClient();
    const opts: Row = {
      host: String(this.cfg.host ?? ''), port: Number(this.cfg.port ?? 22),
      username: this.cfg.username ? String(this.cfg.username) : undefined,
      readyTimeout: Number(this.cfg.timeout ?? 90) * 1000,
    };
    if (this.cfg.private_key) opts.privateKey = String(this.cfg.private_key);
    if (this.cfg.password) opts[this.cfg.private_key ? 'passphrase' : 'password'] = String(this.cfg.password);
    if (this.cfg.host_fingerprint) {
      const expected = String(this.cfg.host_fingerprint).replace(/:/g, '').toLowerCase();
      opts.hostHash = 'md5';
      opts.hostVerifier = (hash: string) => hash.toLowerCase() === expected;
    }
    try { await client.connect(opts as never); } catch (e) {
      throw new InternalServerErrorException(`Could not login with username: ${this.cfg.username}, host: ${this.cfg.host}. ${(e as Error).message}`);
    }
    this.client = client;
    return client;
  }

  private full(p: string): string { return joinRoot(this.root, p); }

  async stat(path: string): Promise<TreeEntry | null> {
    const c = await this.c();
    try {
      const s = await c.stat(this.full(path));
      return { path, type: s.isDirectory ? 'dir' : 'file', size: s.size, mtime: new Date(s.modifyTime) };
    } catch { return null; }
  }

  async list(dir: string): Promise<TreeEntry[]> {
    const c = await this.c();
    const items = await c.list(this.full(dir));
    return items.map((i) => ({ path: dir ? `${dir}/${i.name}` : i.name, type: i.type === 'd' ? 'dir' : 'file', size: i.size, mtime: new Date(i.modifyTime) }));
  }

  async mkdir(path: string): Promise<void> { await (await this.c()).mkdir(this.full(path), true); }
  async read(path: string): Promise<Buffer> { return (await (await this.c()).get(this.full(path))) as Buffer; }
  async write(path: string, data: Buffer): Promise<void> { await (await this.c()).put(data, this.full(path)); }
  async remove(path: string): Promise<void> { await (await this.c()).delete(this.full(path)); }
  async rmdir(path: string): Promise<void> { await (await this.c()).rmdir(this.full(path)); }
  async close(): Promise<void> { await this.client?.end().catch(() => undefined); this.client = null; }
}

// ------------------------------------------------------------------ WebDAV

/** flysystem-webdav deja el tamaño como texto y el tipo que informa el servidor (getcontenttype). */
function davMeta(s: import('webdav').FileStat): Row | undefined {
  if (s.type === 'directory') return undefined;
  const out: Row = { content_length: String(s.size ?? 0) };
  if (s.mime) { out.mimetype = s.mime; out.content_type = s.mime; }
  return out;
}

export class WebDavAdapter implements TreeAdapter {
  private client: import('webdav').WebDAVClient | null = null;
  constructor(private cfg: Row, private root: string) {}

  private async c(): Promise<import('webdav').WebDAVClient> {
    if (this.client) return this.client;
    const { createClient, AuthType } = await import('webdav');
    // auth_type de DreamFactory: 1 = Basic, 2 = NTLM, 4 = Digest.
    const t = Number(this.cfg.auth_type ?? 0);
    this.client = createClient(String(this.cfg.base_uri ?? ''), {
      username: this.cfg.username ? String(this.cfg.username) : undefined,
      password: this.cfg.password ? String(this.cfg.password) : undefined,
      authType: t === 4 ? AuthType.Digest : this.cfg.username ? AuthType.Password : AuthType.None,
    });
    return this.client;
  }

  private full(p: string): string { return joinRoot(this.root, p); }

  async stat(path: string): Promise<TreeEntry | null> {
    try {
      const s = (await (await this.c()).stat(this.full(path))) as import('webdav').FileStat;
      return { path, type: s.type === 'directory' ? 'dir' : 'file', size: s.size, mtime: s.lastmod ? new Date(s.lastmod) : null, meta: davMeta(s) };
    } catch { return null; }
  }

  async list(dir: string): Promise<TreeEntry[]> {
    const items = (await (await this.c()).getDirectoryContents(this.full(dir))) as import('webdav').FileStat[];
    return items.map((i) => ({
      path: dir ? `${dir}/${i.basename}` : i.basename, type: i.type === 'directory' ? 'dir' : 'file', size: i.size,
      mtime: i.lastmod ? new Date(i.lastmod) : null, meta: davMeta(i),
    }));
  }

  async mkdir(path: string): Promise<void> { await (await this.c()).createDirectory(this.full(path), { recursive: true }); }
  async read(path: string): Promise<Buffer> {
    return Buffer.from((await (await this.c()).getFileContents(this.full(path))) as ArrayBuffer);
  }
  async write(path: string, data: Buffer): Promise<void> { await (await this.c()).putFileContents(this.full(path), data); }
  async remove(path: string): Promise<void> { await (await this.c()).deleteFile(this.full(path)); }
  async rmdir(path: string): Promise<void> { await (await this.c()).deleteFile(this.full(path)); }
}
