import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Platform, generateAppKey, getConfig, loadEnv } from '@openfactory/core';
import { migrate, rollbackAll, seed } from '@openfactory/core/migrations';
import { createFirstAdmin } from '../../server/src/setup.ts';

/**
 * CLI de administración (equivale a los comandos artisan que usa DreamFactory):
 *   key:generate          genera APP_KEY en .env
 *   migrate               crea o actualiza las tablas de sistema
 *   seed                  carga los datos iniciales (servicios, apps, plantillas)
 *   migrate:fresh         borra todo y vuelve a crear (pide confirmación con --force)
 *   setup                 migrate + seed + crea el primer administrador
 *   create-admin          crea o actualiza un administrador
 * Opciones: --email --password --first-name --last-name --name --force
 */

function args(): { cmd: string; opts: Record<string, string | true> } {
  const [cmd = 'help', ...rest] = process.argv.slice(2);
  const opts: Record<string, string | true> = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) continue;
    const [k, v] = a.slice(2).split('=', 2);
    if (v !== undefined) opts[k] = v;
    else if (rest[i + 1] && !rest[i + 1].startsWith('--')) opts[k] = rest[++i];
    else opts[k] = true;
  }
  return { cmd, opts };
}

function setEnvValue(file: string, key: string, value: string): void {
  let text = existsSync(file) ? readFileSync(file, 'utf8') : existsSync(resolve('.env.example')) ? readFileSync(resolve('.env.example'), 'utf8') : '';
  const re = new RegExp(`^${key}=.*$`, 'm');
  text = re.test(text) ? text.replace(re, `${key}=${value}`) : `${text.trimEnd()}\n${key}=${value}\n`;
  writeFileSync(file, text);
}

async function ask(q: string, hidden = false): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => { if (s.includes(q)) process.stdout.write(s); };
  const a = await rl.question(q);
  rl.close();
  if (hidden) process.stdout.write('\n');
  return a.trim();
}

async function adminFromOpts(opts: Record<string, string | true>) {
  const s = (k: string) => (typeof opts[k] === 'string' ? (opts[k] as string) : undefined);
  const email = s('email') ?? (await ask('Administrator email: '));
  const password = s('password') ?? (await ask('Password (at least 6 characters): ', true));
  return { email, password, first_name: s('first-name'), last_name: s('last-name'), name: s('name') };
}

async function main(): Promise<void> {
  const { cmd, opts } = args();
  const envFile = resolve(typeof opts.env === 'string' ? opts.env : '.env');
  loadEnv(envFile);

  if (cmd === 'key:generate') {
    const current = process.env.APP_KEY;
    if (current && !opts.force) { console.log('APP_KEY already exists. Use --force to replace it (this invalidates sessions and encrypted data).'); return; }
    const key = generateAppKey();
    setEnvValue(envFile, 'APP_KEY', key);
    console.log(`APP_KEY generated in ${envFile}`);
    return;
  }
  if (cmd === 'help' || !['migrate', 'seed', 'migrate:fresh', 'setup', 'create-admin'].includes(cmd)) {
    console.log('Commands: key:generate, migrate, seed, migrate:fresh --force, setup, create-admin');
    return;
  }

  const platform = new Platform(getConfig());
  try {
    if (cmd === 'migrate:fresh') {
      if (!opts.force) { console.log('This deletes all system tables. Run it again with --force.'); return; }
      await rollbackAll(platform.db);
    }
    if (['migrate', 'migrate:fresh', 'setup'].includes(cmd)) console.log('Migrations:', (await migrate(platform.db)).join(', ') || 'up to date');
    if (['seed', 'migrate:fresh', 'setup'].includes(cmd)) console.log('Seed data:', (await seed(platform.db)).join(', ') || 'already loaded');
    if (cmd === 'setup' || cmd === 'create-admin') {
      const id = await createFirstAdmin(platform, await adminFromOpts(opts), { allowIfExists: cmd === 'create-admin' });
      console.log(`Administrator ready (id ${id}).`);
    }
  } finally {
    await platform.close();
  }
}

main().catch((e) => { console.error((e as Error).message ?? e); process.exit(1); });
