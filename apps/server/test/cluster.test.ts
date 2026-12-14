import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { clusterSize } from '../src/cluster.ts';

describe('OF_CLUSTER_WORKERS', () => {
  it('interpreta el número de procesos', () => {
    expect(clusterSize({})).toBe(0);
    expect(clusterSize({ OF_CLUSTER_WORKERS: '0' })).toBe(0);
    expect(clusterSize({ OF_CLUSTER_WORKERS: '1' })).toBe(0);
    expect(clusterSize({ OF_CLUSTER_WORKERS: '3' })).toBe(3);
    expect(clusterSize({ OF_CLUSTER_WORKERS: 'auto' })).toBeGreaterThanOrEqual(2);
    expect(() => clusterSize({ OF_CLUSTER_WORKERS: 'muchos' })).toThrow(/OF_CLUSTER_WORKERS/);
  });
});

const root = resolve(import.meta.dirname, '../../..');
const tsx = join(root, 'node_modules/.bin/tsx');
const port = 39000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}/api/v2`;
let dir = '';
let proc: ChildProcess | null = null;

async function login(): Promise<string> {
  const r = await fetch(`${base}/system/admin/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@cluster.test', password: 'Passw0rd!123' }) });
  return ((await r.json()) as { session_token: string }).session_token;
}

describe('modo cluster con 3 procesos', () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'of-cluster-'));
    writeFileSync(join(dir, '.env'), [
      `PORT=${port}`, 'HOST=127.0.0.1', `APP_KEY=base64:${randomBytes(32).toString('base64')}`,
      'DB_CONNECTION=sqlite', `DB_DATABASE=${join(dir, 'sys.sqlite')}`, 'OF_CLUSTER_WORKERS=3', 'OF_LOGIN_MAX_ATTEMPTS=2',
    ].join('\n'));
    execFileSync(tsx, [join(root, 'apps/cli/src/main.ts'), 'setup', '--email', 'admin@cluster.test', '--password', 'Passw0rd!123', '--name', 'Admin'], { cwd: dir, stdio: 'ignore' });
    proc = spawn(tsx, [join(root, 'apps/server/src/main.ts')], { cwd: dir, stdio: 'ignore' });
    for (let i = 0; i < 120; i++) {
      if (readFileSafe(join(dir, 'storage/logs/startup.log')).includes('cluster mode, 3 workers')) return;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`cluster did not start:\n${readFileSafe(join(dir, 'storage/logs/startup.log'))}`);
  }, 60_000);

  afterAll(async () => {
    if (proc && proc.exitCode === null) {
      const exited = new Promise((r) => proc!.once('exit', r));
      proc.kill('SIGTERM');
      await exited;
    }
    const log = readFileSafe(join(dir, 'storage/logs/startup.log'));
    rmSync(dir, { recursive: true, force: true });
    expect(log).toContain('Stopped gracefully.');
  }, 30_000);

  it('la lista negra de JWT vale en todos los procesos', async () => {
    const t = await login();
    const get = () => fetch(`${base}/system/admin/session`, { headers: { 'X-DreamFactory-Session-Token': t } }).then((r) => r.status);
    expect(new Set(await Promise.all(Array.from({ length: 12 }, get)))).toEqual(new Set([200]));
    await fetch(`${base}/system/admin/session`, { method: 'DELETE', headers: { 'X-DreamFactory-Session-Token': t } });
    const after = await Promise.all(Array.from({ length: 12 }, get));
    expect(after.every((s) => s !== 200)).toBe(true);
  });

  it('un script editado se aplica en todos los procesos', async () => {
    const t = await login();
    const h = { 'X-DreamFactory-Session-Token': t, 'content-type': 'application/json' };
    await fetch(`${base}/system/service`, { method: 'POST', headers: h, body: JSON.stringify({ resource: [{ name: 'cl', label: 'cl', type: 'v8js', is_active: true, config: { content: 'return {v: 0};' } }] }) });
    const call = () => Promise.all(Array.from({ length: 12 }, () => fetch(`${base}/cl`, { headers: h }).then((r) => r.json() as Promise<{ v: number; tag?: string }>)));
    await call();
    for (const tag of ['A', 'B']) {
      await fetch(`${base}/system/event_script/cl.get.post_process`, { method: tag === 'A' ? 'POST' : 'PATCH', headers: h, body: JSON.stringify({ type: 'v8js', is_active: true, allow_event_modification: true, content: `event.response.content.tag = "${tag}";` }) });
      expect((await call()).map((r) => r.tag)).toEqual(Array(12).fill(tag));
    }
  });

  it('el límite de intentos de login se comparte', async () => {
    const bad = () => fetch(`${base}/system/admin/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@cluster.test', password: 'mal' }) }).then((r) => r.status);
    const seq: number[] = [];
    for (let i = 0; i < 5; i++) { seq.push(await bad()); await new Promise((r) => setTimeout(r, 30)); }
    expect(seq).toEqual([401, 401, 429, 429, 429]);
  });
});

function readFileSafe(p: string): string { try { return readFileSync(p, 'utf8'); } catch { return ''; } }
