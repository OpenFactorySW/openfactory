import { execFile } from 'node:child_process';
import { programFor, withProgramDir } from './engines/programs.ts';

/** Comando que usa cada tipo de script y cómo pedirle su versión. */
const PROGRAMS: Record<string, { env: string; command: string; args: string[] }> = {
  nodejs: { env: 'DF_NODEJS_PATH', command: 'node', args: ['--version'] },
  typescript: { env: 'DF_NODEJS_PATH', command: 'node', args: ['--version'] },
  php: { env: 'DF_PHP_PATH', command: 'php', args: ['--version'] },
  python: { env: 'DF_PYTHON_PATH', command: 'python3', args: ['--version'] },
  go: { env: 'DF_GO_PATH', command: 'go', args: ['version'] },
  rust: { env: 'DF_CARGO_PATH', command: 'cargo', args: ['--version'] },
};

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 10_000, env: withProgramDir(command, { ...process.env, GOTOOLCHAIN: 'local' }) }, (err, stdout, stderr) => {
      if (err) reject(err); else resolve(`${stdout}${stderr}`.trim().split('\n')[0] ?? '');
    });
  });
}

type Versions = Record<string, { command: string; version: string | null; error?: string; env?: string; env_set?: boolean }>;
let cache: { at: number; data: Promise<Versions> } | null = null;

/** Versiones instaladas de node, php, python3, go y cargo (se guardan un minuto). v8js corre dentro del servidor. */
export function scriptVersions(): Promise<Versions> {
  if (cache && Date.now() - cache.at < 60_000) return cache.data;
  const data = (async () => {
    const out: Versions = { v8js: { command: process.execPath, version: process.version } };
    await Promise.all(Object.entries(PROGRAMS).map(async ([type, p]) => {
      const command = programFor(p.env, p.command);
      const info = { env: p.env, env_set: !!process.env[p.env] };
      try { out[type] = { command, version: await run(command, p.args), ...info }; } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        out[type] = { ...info, command, version: null, error: code === 'ENOENT' ? (command.includes('/')
          ? `No existe "${command}". Revisa la ruta en ${p.env}.`
          : `No se encontró "${command}" en el PATH ni en las carpetas comunes. Instálalo o indica la ruta con ${p.env}.`)
          : /rustup could not choose|no default toolchain|default toolchain/i.test(`${(e as Error).message}`) ? 'rustup está instalado pero no tiene un toolchain por defecto. Ejecuta: rustup default stable' : (e as Error).message.split('\n')[0] };
      }
    }));
    return out;
  })();
  cache = { at: Date.now(), data };
  return data;
}
