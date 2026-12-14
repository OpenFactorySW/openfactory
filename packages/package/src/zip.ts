import { BadRequestException, InternalServerErrorException } from '@openfactory/core';
import { readZipEntries, zipToBuffer } from '@openfactory/file';

type ZipJs = typeof import('@zip.js/zip.js');
let lib: ZipJs | null = null;
async function zipjs(): Promise<ZipJs> {
  if (!lib) {
    lib = await import('@zip.js/zip.js');
    lib.configure({ useWebWorkers: false });
  }
  return lib;
}

/**
 * Lee un zip completo en memoria. Con contraseña descifra entradas ZipCrypto o AES, como
 * ZipArchive::setPassword. Las carpetas quedan como entradas que terminan en "/".
 */
export async function readZip(data: Uint8Array, password?: string | null): Promise<Map<string, Uint8Array>> {
  // Sin contraseña y sin entradas cifradas: node:zlib. Con cifrado (ZipCrypto o AES): zip.js.
  if (!password) {
    let entries: ReturnType<typeof readZipEntries> | null = null;
    try { entries = readZipEntries(data); } catch { entries = null; }
    if (entries && !entries.some((e) => e.encrypted)) {
      const out = new Map<string, Uint8Array>();
      try {
        for (const e of entries) {
          if (e.directory) out.set(e.name, new Uint8Array(0));
          else out.set(e.name, await e.read());
        }
      } catch {
        throw new InternalServerErrorException('Failed to open imported zip file.');
      }
      return out;
    }
  }
  const z = await zipjs();
  const out = new Map<string, Uint8Array>();
  let reader: InstanceType<ZipJs['ZipReader']> | null = null;
  try {
    reader = new z.ZipReader(new z.Uint8ArrayReader(data), password ? { password } : {});
    const entries = await reader.getEntries();
    for (const e of entries) {
      if (e.directory) { out.set(e.filename.endsWith('/') ? e.filename : `${e.filename}/`, new Uint8Array(0)); continue; }
      if (!('getData' in e) || !e.getData) continue;
      try {
        out.set(e.filename, await e.getData(new z.Uint8ArrayWriter(), password ? { password } : {}));
      } catch (err) {
        // Sin contraseña (o con una equivocada) la entrada cifrada no se puede leer.
        if (e.filename === 'package.json') {
          throw new BadRequestException('Cannot read package manifest. A valid password is required if this is a secured package.');
        }
        throw err;
      }
    }
  } catch (e) {
    if (e instanceof BadRequestException) throw e;
    throw new InternalServerErrorException('Failed to open imported zip file.');
  } finally {
    await reader?.close().catch(() => undefined);
  }
  return out;
}

/** Arma un zip; con contraseña lo cifra con ZipCrypto como "zip -r -P" en Package::saveZipFile (zip.js); sin ella usa node:zlib. */
export async function writeZip(files: [string, Uint8Array][], password?: string | null): Promise<Uint8Array> {
  if (!password) return zipToBuffer(files);
  const z = await zipjs();
  const writer = new z.ZipWriter(new z.Uint8ArrayWriter(), password ? { password, zipCrypto: true } : {});
  for (const [name, data] of files) {
    if (name.endsWith('/')) await writer.add(name, undefined, { directory: true });
    else await writer.add(name, new z.Uint8ArrayReader(data));
  }
  return writer.close();
}
