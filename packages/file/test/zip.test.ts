import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { readZipEntries, zipToBuffer, zipToTempFile } from '../src/zip.ts';

const has = (cmd: string) => { try { execFileSync(cmd, ['-v'], { stdio: 'ignore' }); return true; } catch { return false; } };
const big = Buffer.from(JSON.stringify(Array.from({ length: 5000 }, (_, i) => ({ id: i, name: `fila ${i}` }))));
const rnd = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 7919) % 251));

async function readAll(z: Uint8Array): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const e of readZipEntries(z)) out.set(e.name, e.directory ? '<dir>' : (await e.read()).toString('base64'));
  return out;
}

describe('zip con node:zlib', () => {
  it('arma y lee: archivos, binarios, vacíos, carpetas, nombres UTF-8 y streams', async () => {
    const z = await zipToBuffer([
      ['a.txt', Buffer.from('hola')],
      ['datos/big.json', big],
      ['datos/bin.dat', rnd],
      ['vacío.txt', new Uint8Array(0)],
      ['carpeta/', null],
      ['stream.json', Readable.from([big.subarray(0, 1000), big.subarray(1000)])],
    ]);
    const m = await readAll(z);
    expect([...m.keys()]).toEqual(['a.txt', 'datos/big.json', 'datos/bin.dat', 'vacío.txt', 'carpeta/', 'stream.json']);
    expect(Buffer.from(m.get('a.txt')!, 'base64').toString()).toBe('hola');
    expect(Buffer.from(m.get('datos/big.json')!, 'base64').equals(big)).toBe(true);
    expect(Buffer.from(m.get('datos/bin.dat')!, 'base64').equals(rnd)).toBe(true);
    expect(m.get('vacío.txt')).toBe('');
    expect(m.get('carpeta/')).toBe('<dir>');
    expect(Buffer.from(m.get('stream.json')!, 'base64').equals(big)).toBe(true);
    expect(z.length).toBeLessThan(big.length);
  });

  it.runIf(has('unzip'))('unzip del sistema acepta el zip (también desde archivo temporal)', async () => {
    const t = await zipToTempFile((async function* () {
      yield ['x/uno.txt', Buffer.from('uno')] as [string, Buffer];
      yield ['x/dos.json', Readable.from([big])] as [string, Readable];
      yield ['ñandú/', null] as [string, null];
    })());
    try {
      const out = execFileSync('unzip', ['-t', t.path]).toString();
      expect(out).toContain('No errors detected');
      const dir = mkdtempSync(join(tmpdir(), 'ofz-'));
      execFileSync('unzip', ['-q', t.path, '-d', dir]);
      expect(readFileSync(join(dir, 'x/dos.json')).equals(big)).toBe(true);
    } finally { await t.cleanup(); }
  });

  it.runIf(has('zip'))('lee zips hechos con zip del sistema', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ofz-'));
    mkdirSync(join(dir, 'src/sub'), { recursive: true });
    writeFileSync(join(dir, 'src/sub/big.json'), big);
    writeFileSync(join(dir, 'src/a.txt'), 'hola');
    execFileSync('zip', ['-qr', join(dir, 'out.zip'), 'src'], { cwd: dir });
    const m = await readAll(readFileSync(join(dir, 'out.zip')));
    expect(m.get('src/sub/')).toBe('<dir>');
    expect(Buffer.from(m.get('src/sub/big.json')!, 'base64').equals(big)).toBe(true);
    // Con streaming desde stdin (descriptor de datos)
    const piped = execFileSync('zip', ['-q', '-', '-'], { input: big });
    const e = readZipEntries(piped);
    expect((await e[0].read()).equals(big)).toBe(true);
  });

  it('rechaza zips dañados o cifrados', async () => {
    expect(() => readZipEntries(Buffer.from('no es un zip'))).toThrow(/invalid zip/);
    const z = Buffer.from(await zipToBuffer([['a.json', big]]));
    z[60] ^= 0xff;
    await expect(readZipEntries(z)[0].read()).rejects.toThrow();
  });
});
