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

type Versions = Record<string, { command: string; version: string | null; error?: string; error_code?: string; env?: string; env_set?: boolean }>;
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
        const msg = (e as Error).message;
        // error_code: la administración muestra su propio texto, en el idioma de la instancia.
        const [error, error_code] = (e as NodeJS.ErrnoException).code === 'ENOENT'
          ? (command.includes('/')
            ? [`"${command}" does not exist. Check the path in ${p.env}.`, 'bad_path'] as const
            : [`"${command}" was not found in the PATH or in the usual folders. Install it or set its path in ${p.env}.`, 'not_found'] as const)
          : /rustup could not choose|no default toolchain|default toolchain/i.test(msg)
            ? ['rustup is installed but has no default toolchain. Run: rustup default stable', 'no_toolchain'] as const
            : [msg.split('\n')[0], undefined] as const;
        out[type] = { ...info, command, version: null, error, ...(error_code && { error_code }) };
      }
    }));
    return out;
  })();
  cache = { at: Date.now(), data };
  return data;
}
