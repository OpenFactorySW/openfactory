import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable, Transform, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

/**
 * Zip con node:zlib (C nativo, fuera del hilo principal) en lugar de fflate (JavaScript).
 * - ZipWriter escribe entrada por entrada en un Writable (archivo, respuesta HTTP, memoria):
 *   nunca arma el zip completo en memoria y respeta la contrapresión del destino.
 * - readZip lee un zip ya cargado y descomprime una entrada a la vez.
 * Sin cifrado ni ZIP64 (como fflate); los paquetes con contraseña siguen usando zip.js.
 */

const deflateRaw = promisify(zlib.deflateRaw);
const inflateRaw = promisify(zlib.inflateRaw);
const LEVEL = 6;
const MAX32 = 0xffffffff;
const FLAG_UTF8 = 0x0800;
const FLAG_DESCRIPTOR = 0x0008;
const VERSION_MADE_BY = (3 << 8) | 20; // Unix, zip 2.0
const VERSION_NEEDED = 20;

interface CentralEntry {
  name: Buffer;
  flags: number;
  method: number;
  time: number;
  date: number;
  crc: number;
  csize: number;
  usize: number;
  offset: number;
  external: number;
}

function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

function nameFlags(name: Buffer, str: string): number {
  return name.length !== str.length || /[^\x20-\x7e]/.test(str) ? FLAG_UTF8 : 0;
}

export class ZipWriter {
  private offset = 0;
  private readonly entries: CentralEntry[] = [];
  private error: Error | null = null;

  constructor(private readonly sink: Writable) {
    sink.on('error', (e) => { this.error = e; });
  }

  private async write(buf: Buffer): Promise<void> {
    if (this.error) throw this.error;
    this.offset += buf.length;
    if (this.offset > MAX32) throw new Error('Zip file too large (over 4 GB).');
    if (!this.sink.write(buf)) {
      await new Promise<void>((resolve, reject) => {
        const onDrain = () => { this.sink.off('error', onErr); resolve(); };
        const onErr = (e: Error) => { this.sink.off('drain', onDrain); reject(e); };
        this.sink.once('drain', onDrain);
        this.sink.once('error', onErr);
      });
    }
  }

  private localHeader(e: CentralEntry): Buffer {
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(VERSION_NEEDED, 4);
    h.writeUInt16LE(e.flags, 6);
    h.writeUInt16LE(e.method, 8);
    h.writeUInt16LE(e.time, 10);
    h.writeUInt16LE(e.date, 12);
    const descriptor = (e.flags & FLAG_DESCRIPTOR) !== 0;
    h.writeUInt32LE(descriptor ? 0 : e.crc, 14);
    h.writeUInt32LE(descriptor ? 0 : e.csize, 18);
    h.writeUInt32LE(descriptor ? 0 : e.usize, 22);
    h.writeUInt16LE(e.name.length, 26);
    h.writeUInt16LE(0, 28);
    return Buffer.concat([h, e.name]);
  }

  private entry(name: string, date: Date, dir: boolean): CentralEntry {
    const nameBuf = Buffer.from(name, 'utf8');
    if (nameBuf.length > 0xffff) throw new Error(`Zip entry name too long: ${name.slice(0, 80)}...`);
    if (this.entries.length >= 0xffff) throw new Error('Too many files for a zip (over 65535).');
    const { time, date: d } = dosDateTime(date);
    return {
      name: nameBuf, flags: nameFlags(nameBuf, name), method: 0, time, date: d, crc: 0, csize: 0, usize: 0,
      offset: this.offset,
      // Permisos Unix (drwxr-xr-x / -rw-r--r--) y el bit de carpeta de MS-DOS.
      external: dir ? ((0o040755 << 16) | 0x10) >>> 0 : (0o100644 << 16) >>> 0,
    };
  }

  /** Agrega una carpeta (el nombre termina en "/"). */
  async addDirectory(name: string, date = new Date()): Promise<void> {
    const e = this.entry(name.endsWith('/') ? name : `${name}/`, date, true);
    await this.write(this.localHeader(e));
    this.entries.push(e);
  }

  /** Agrega un archivo ya cargado; se comprime en el pool de hilos de libuv. */
  async addBuffer(name: string, data: Uint8Array, date = new Date()): Promise<void> {
    if (name.endsWith('/')) return this.addDirectory(name, date);
    const e = this.entry(name, date, false);
    const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    e.crc = zlib.crc32(buf);
    e.usize = buf.length;
    let body: Buffer = buf;
    if (buf.length) {
      const packed = await deflateRaw(buf, { level: LEVEL });
      if (packed.length < buf.length) { body = packed; e.method = 8; }
    }
    e.csize = body.length;
    await this.write(this.localHeader(e));
    await this.write(body);
    this.entries.push(e);
  }

  /** Agrega un archivo leído de un stream, sin cargarlo entero (CRC y tamaños van al final). */
  async addStream(name: string, source: Readable, date = new Date()): Promise<void> {
    const e = this.entry(name, date, false);
    e.method = 8;
    e.flags |= FLAG_DESCRIPTOR;
    await this.write(this.localHeader(e));
    const deflate = zlib.createDeflateRaw({ level: LEVEL });
    let crc = 0;
    let usize = 0;
    const measure = new Transform({
      transform(c: Buffer, _enc, cb) { crc = zlib.crc32(c, crc); usize += c.length; cb(null, c); },
    });
    const done = pipeline(source, measure, deflate);
    done.catch(() => undefined);
    try {
      for await (const chunk of deflate) {
        e.csize += (chunk as Buffer).length;
        await this.write(chunk as Buffer);
      }
    } catch (err) {
      source.destroy();
      throw err;
    }
    await done;
    if (usize > MAX32) throw new Error('Zip file too large (over 4 GB).');
    e.crc = crc >>> 0;
    e.usize = usize;
    const dd = Buffer.alloc(16);
    dd.writeUInt32LE(0x08074b50, 0);
    dd.writeUInt32LE(e.crc, 4);
    dd.writeUInt32LE(e.csize, 8);
    dd.writeUInt32LE(e.usize, 12);
    await this.write(dd);
    this.entries.push(e);
  }

  /** Escribe el directorio central y cierra el destino. */
  async finish(): Promise<void> {
    const start = this.offset;
    for (const e of this.entries) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE(VERSION_MADE_BY, 4);
      h.writeUInt16LE(VERSION_NEEDED, 6);
      h.writeUInt16LE(e.flags, 8);
      h.writeUInt16LE(e.method, 10);
      h.writeUInt16LE(e.time, 12);
      h.writeUInt16LE(e.date, 14);
      h.writeUInt32LE(e.crc, 16);
      h.writeUInt32LE(e.csize, 20);
      h.writeUInt32LE(e.usize, 24);
      h.writeUInt16LE(e.name.length, 28);
      h.writeUInt32LE(e.external, 38);
      h.writeUInt32LE(e.offset, 42);
      await this.write(Buffer.concat([h, e.name]));
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.entries.length, 8);
    end.writeUInt16LE(this.entries.length, 10);
    end.writeUInt32LE(this.offset - start, 12);
    end.writeUInt32LE(start, 16);
    await this.write(end);
    await new Promise<void>((resolve, reject) => {
      if (this.error) { reject(this.error); return; }
      this.sink.once('error', reject);
      this.sink.end(() => resolve());
    });
  }
}

export type ZipSource = Uint8Array | Readable | null;

/** Arma un zip en memoria. Las carpetas van como nombres terminados en "/" (contenido null o vacío). */
export async function zipToBuffer(files: Iterable<[string, ZipSource]> | AsyncIterable<[string, ZipSource]>): Promise<Buffer> {
  const sink = new PassThrough();
  const chunks: Buffer[] = [];
  sink.on('data', (c: Buffer) => chunks.push(c));
  const w = new ZipWriter(sink);
  for await (const [name, data] of files) await addEntry(w, name, data);
  await w.finish();
  return Buffer.concat(chunks);
}

/** Arma un zip en un archivo temporal; devuelve su ruta, tamaño y una función para borrarlo. */
export async function zipToTempFile(files: AsyncIterable<[string, ZipSource]>): Promise<{ path: string; size: number; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'openfactory-zip-'));
  const path = join(dir, 'archive.zip');
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    const w = new ZipWriter(createWriteStream(path));
    for await (const [name, data] of files) await addEntry(w, name, data);
    await w.finish();
    return { path, size: (await stat(path)).size, cleanup };
  } catch (e) {
    await cleanup();
    throw e;
  }
}

async function addEntry(w: ZipWriter, name: string, data: ZipSource): Promise<void> {
  if (name.endsWith('/')) await w.addDirectory(name);
  else if (data instanceof Readable) await w.addStream(name, data);
  else await w.addBuffer(name, data ?? new Uint8Array(0));
}

// ------------------------------------------------------------------ lectura

export interface ZipEntry {
  name: string;
  directory: boolean;
  encrypted: boolean;
  /** Contenido descomprimido (inflate en el pool de hilos de libuv). */
  read(): Promise<Buffer>;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

function decodeName(raw: Buffer, flags: number): string {
  if (flags & FLAG_UTF8) return raw.toString('utf8');
  // Sin la marca UTF-8: muchos programas (macOS, 7-Zip) igual guardan UTF-8; si no lo es, Latin-1.
  try { return utf8.decode(raw); } catch { return raw.toString('latin1'); }
}

/** Lista las entradas de un zip completo en memoria, en el orden de su directorio central. */
export function readZipEntries(zip: Uint8Array): ZipEntry[] {
  const buf = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('invalid zip data');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === MAX32) throw new Error('ZIP64 archives are not supported');
  const out: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('invalid zip data');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = decodeName(buf.subarray(p + 46, p + 46 + nameLen), flags);
    p += 46 + nameLen + extraLen + commentLen;
    const encrypted = (flags & 1) !== 0;
    out.push({
      name,
      directory: name.endsWith('/'),
      encrypted,
      async read() {
        if (encrypted) throw new Error(`entry "${name}" is encrypted`);
        if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new Error('invalid zip data');
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const raw = buf.subarray(start, start + csize);
        if (raw.length !== csize) throw new Error('invalid zip data');
        let data: Buffer;
        if (method === 0) data = Buffer.from(raw);
        else if (method === 8) data = await inflateRaw(raw);
        else throw new Error(`unsupported compression method ${method}`);
        if (data.length !== usize || zlib.crc32(data) !== crc) throw new Error(`invalid zip data (entry "${name}" is corrupt)`);
        return data;
      },
    });
  }
  return out;
}
