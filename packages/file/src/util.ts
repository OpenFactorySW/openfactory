import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';

/** Ayudas de rutas y tipos MIME de FileUtilities (df-core). */

export function fixFolderPath(path: string): string {
  return path ? path.replace(/\/+$/, '') + '/' : path;
}

export function getParentFolder(path: string): string {
  const p = path.replace(/\/+$/, '');
  const i = p.lastIndexOf('/');
  return i === -1 ? '' : p.slice(0, i);
}

export function getNameFromPath(path: string): string {
  const p = path.replace(/\/+$/, '');
  if (!p) return '.';
  const i = p.lastIndexOf('/');
  return i === -1 ? p : p.slice(i + 1);
}

/** basename de PHP: el último segmento sin barras finales. */
export function phpBasename(path: string): string {
  return basename(path.replace(/\/+$/, ''));
}

export function fileExtension(path: string): string {
  return extname(path).replace(/^\./, '');
}

let mimeTable: Record<string, string> | null = null;
function table(): Record<string, string> {
  mimeTable ??= JSON.parse(readFileSync(new URL('./mime-types.json', import.meta.url), 'utf8')) as Record<string, string>;
  return mimeTable;
}

/**
 * determineContentType: por extensión (la tabla de df-core). DreamFactory primero consulta libmagic;
 * aquí solo se distinguen los contenidos binarios sin extensión conocida.
 */
export function contentType(ext: string, content?: Buffer, def = 'application/octet-stream'): string {
  const e = ext.toLowerCase();
  if (e === 'dfpkg') return 'application/zip';
  const t = table()[e];
  if (t) return t;
  if (content && content.length) {
    if (content[0] === 0x50 && content[1] === 0x4b) return 'application/zip';
    if (!content.subarray(0, 512).includes(0)) return 'text/plain';
  }
  return def;
}

export function isZipContent(ct: string | undefined): boolean {
  const c = (ct ?? '').toLowerCase();
  return c === 'application/zip' || c === 'application/x-zip-compressed';
}

/** gmdate('D, d M Y H:i:s \G\M\T'). */
export function httpDate(d: Date | number): string {
  return new Date(d).toUTCString();
}
