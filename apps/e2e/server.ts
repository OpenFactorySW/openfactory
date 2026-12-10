/**
 * Arranca OpenFactory para las pruebas e2e con una base de sistema SQLite nueva en una carpeta temporal:
 * corre `setup` (migraciones, datos iniciales y el primer administrador) y después el servidor.
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADMIN, PORT } from './env.ts';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const dir = mkdtempSync(join(tmpdir(), 'openfactory-e2e-'));
mkdirSync(join(dir, 'databases'));
const env = {
  ...process.env,
  PORT: String(PORT), HOST: '127.0.0.1',
  APP_KEY: 'base64:' + randomBytes(32).toString('base64'),
  DB_CONNECTION: 'sqlite', DB_DATABASE: join(dir, 'system.sqlite'),
  // Las pruebas buscan los textos en español.
  OF_DEFAULT_LOCALE: 'es',
  DF_SQLITE_STORAGE: join(dir, 'databases'), DF_MANAGED_STORAGE_PATH: join(dir, 'storage'),
};
const tsx = join(root, 'node_modules', '.bin', 'tsx');
execFileSync(tsx, [join(root, 'apps/cli/src/main.ts'), 'setup', '--env', join(dir, '.env'), '--email', ADMIN.email, '--password', ADMIN.password, '--first-name', 'E2E', '--last-name', 'Admin', '--name', 'Admin'], { env, cwd: dir, stdio: 'inherit' });
const server = spawn(tsx, [join(root, 'apps/server/src/main.ts')], { env, cwd: dir, stdio: 'inherit' });
const stop = () => { server.kill('SIGTERM'); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('exit', (code) => { rmSync(dir, { recursive: true, force: true }); process.exit(code ?? 0); });
