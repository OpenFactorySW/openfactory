import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AppLogger } from '../src/logger.ts';

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'of-log-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('log de la aplicación', () => {
  it('escribe dreamfactory.log con el formato de DF y respeta el nivel', async () => {
    const dir = tmp();
    const log = new AppLogger({ mode: 'single', level: 'warning', dir, now: () => new Date(2026, 11, 10, 9, 5, 7) });
    log.info('no se escribe');
    log.warning('cuidado %s', 'x');
    log.error(new Error('falló'));
    log.always('notice', 'arranque');
    await log.close();
    const text = readFileSync(join(dir, 'dreamfactory.log'), 'utf8');
    expect(text).not.toContain('no se escribe');
    expect(text).toContain('[2026-12-10 09:05:07] local.WARNING: cuidado x\n');
    expect(text).toMatch(/local\.ERROR: Error: falló\n\s+at /);
    expect(text).toContain('local.NOTICE: arranque');
  });

  it('modo daily: un archivo por día y solo los últimos N', async () => {
    const dir = tmp();
    for (const d of ['2026-12-01', '2026-12-02', '2026-12-03']) writeFileSync(join(dir, `dreamfactory-${d}.log`), 'x\n');
    const log = new AppLogger({ mode: 'daily', level: 'debug', dir, maxFiles: 2, now: () => new Date(2026, 11, 10, 1, 0, 0) });
    log.debug('hola');
    await log.close();
    expect(readdirSync(dir).sort()).toEqual(['dreamfactory-2026-12-03.log', 'dreamfactory-2026-12-10.log']);
    expect(readFileSync(join(dir, 'dreamfactory-2026-12-10.log'), 'utf8')).toContain('local.DEBUG: hola');
  });

  it('errorlog/syslog no escriben archivos', async () => {
    const dir = tmp();
    const log = new AppLogger({ mode: 'errorlog', level: 'debug', dir });
    log.error('nada');
    await log.close();
    expect(readdirSync(dir)).toEqual([]);
  });
});
