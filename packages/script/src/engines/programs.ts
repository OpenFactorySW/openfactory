import { accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';

/**
 * Carpetas donde suelen quedar node, php, python3, go y cargo y que a menudo faltan en el PATH del
 * proceso del servidor (por ejemplo al arrancarlo desde un IDE o un servicio): Homebrew en macOS,
 * rustup, la instalación oficial de Go y las rutas típicas de Linux.
 */
export function extraProgramDirs(): string[] {
  const home = homedir();
  return [
    '/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/usr/local/sbin',
    join(home, '.cargo', 'bin'), '/opt/homebrew/opt/rustup/bin', '/usr/local/opt/rustup/bin', '/usr/local/go/bin', '/opt/homebrew/opt/go/libexec/bin', join(home, 'go', 'bin'),
    '/opt/homebrew/opt/php/bin', '/opt/homebrew/opt/python@3/bin', '/usr/bin', '/bin', '/snap/bin',
  ];
}

function isExecutable(p: string): boolean {
  try { accessSync(p, constants.X_OK); return true; } catch { return false; }
}

const cache = new Map<string, string>();

/** Ruta del programa: tal cual si es absoluta, si no la primera que exista en el PATH o en las carpetas comunes. */
export function resolveProgram(command: string): string {
  if (!command || isAbsolute(command) || command.includes('/') || command.includes('\\')) return command;
  const hit = cache.get(command);
  if (hit) return hit;
  const exts = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
  const dirs = [...(process.env.PATH ?? '').split(delimiter).filter(Boolean), ...extraProgramDirs()];
  for (const d of dirs) {
    for (const e of exts) {
      const p = join(d, command + e);
      if (isExecutable(p)) { cache.set(command, p); return p; }
    }
  }
  return command;
}

/** Comando de un motor: el de la configuración del servicio, la variable DF_*_PATH o el nombre por defecto, ya resuelto. */
export function programFor(envVar: string, def: string, override?: unknown): string {
  return resolveProgram(String(override || process.env[envVar] || def));
}

/** Entorno con la carpeta del programa al inicio del PATH (cargo necesita encontrar rustc a su lado). */
export function withProgramDir(command: string, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (!isAbsolute(command)) return env;
  return { ...env, PATH: [dirname(command), env.PATH ?? ''].filter(Boolean).join(delimiter) };
}
