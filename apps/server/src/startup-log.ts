import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Log de arranque: storage/logs/startup.log (o APP_LOG_PATH/startup.log).
 *
 * Una línea por evento del ciclo de vida del proceso: arranque pedido, cada etapa,
 * arranque completo, fallo con la etapa y la causa, detención y caídas. Se escribe
 * de forma síncrona para que el motivo quede guardado aunque el proceso termine
 * justo después. Es independiente del log de la aplicación (dreamfactory.log), que
 * filtra por APP_LOG_LEVEL y se abre más tarde en el arranque.
 */

const MAX_BYTES = 1024 * 1024;
let file = '';
let stage = 'init';
let startedAt = Date.now();
let errorLogged = false;

function stamp(): string {
  const d = new Date();
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  const off = -d.getTimezoneOffset();
  const tz = `${off >= 0 ? '+' : '-'}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${tz}`;
}

function path(): string {
  if (!file) {
    const dir = resolve(process.env.APP_LOG_PATH ?? join(process.env.DF_MANAGED_STORAGE_PATH || './storage', 'logs'));
    try { mkdirSync(dir, { recursive: true }); } catch { /* se informa al escribir */ }
    file = join(dir, 'startup.log');
    // Rotación simple: al pasar de 1 MB se guarda como startup.log.1.
    try { if (statSync(file).size > MAX_BYTES) renameSync(file, `${file}.1`); } catch { /* no existe */ }
  }
  return file;
}

export function startupLog(level: 'INFO' | 'ERROR' | 'WARN', message: string): void {
  if (level === 'ERROR') errorLogged = true;
  const line = `[${stamp()}] [PID ${process.pid}] ${level} ${message}\n`;
  try { appendFileSync(path(), line); } catch { /* sin permiso de escritura: queda en la consola */ }
  (level === 'ERROR' ? process.stderr : process.stdout).write(line);
}

/** Marca la etapa actual; si el arranque falla, el error dice en cuál fue. */
export function startupStage(name: string): void {
  stage = name;
  if (process.env.OF_STARTUP_LOG_VERBOSE === 'true') startupLog('INFO', `stage: ${name}`);
}

/** Traduce los errores más comunes a una causa y qué hacer. */
export function explain(e: unknown): string {
  const err = e as NodeJS.ErrnoException & { address?: string; port?: number };
  const code = err?.code ?? '';
  const msg = err?.message ?? String(e);
  if (code === 'EADDRINUSE') return `port ${err.port ?? process.env.PORT ?? 8080} is already in use by another program. Stop that program or change PORT in .env.`;
  if (code === 'EACCES' && /listen/.test(msg)) return `no permission to use port ${err.port ?? process.env.PORT}. Ports below 1024 need elevated privileges; use a higher one (for example 8080).`;
  if (code === 'EADDRNOTAVAIL') return `address HOST=${process.env.HOST} does not exist on this machine. Use 0.0.0.0 or a local IP.`;
  if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'ENOTFOUND' || code === 'EHOSTUNREACH') {
    return `could not connect to the system database (${process.env.DB_CONNECTION ?? 'sqlite'} at ${process.env.DB_HOST ?? '?'}:${process.env.DB_PORT || 'default port'}): ${code}. Check that the database server is running and the DB_* settings in .env.`;
  }
  if (code === 'ER_ACCESS_DENIED_ERROR' || code === '28P01' || /password authentication failed|Access denied|Login failed/i.test(msg)) {
    return `the system database rejected the username or password (DB_USERNAME / DB_PASSWORD in .env): ${msg}`;
  }
  if (code === 'ER_BAD_DB_ERROR' || code === '3D000' || /Unknown database|does not exist/i.test(msg)) {
    return `the system database does not exist (DB_DATABASE in .env). Create it first: ${msg}`;
  }
  if (code === 'SQLITE_CANTOPEN' || (/SQLITE/.test(code) && /open/i.test(msg))) {
    return `could not open the SQLite database ${process.env.DB_DATABASE ?? ''}. Check that the folder exists and is writable: ${msg}`;
  }
  if (code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND') return `a dependency is missing (${msg}). Run pnpm install.`;
  if (code === 'EACCES' || code === 'EPERM') return `permission denied: ${msg}. Check the permissions of the storage/ folder.`;
  return msg;
}

/** Registra el inicio del proceso y los eventos que lo terminan. */
export function beginStartup(info: Record<string, string | number | undefined>): void {
  startedAt = Date.now();
  stage = 'init';
  const details = Object.entries(info).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${v}`).join(' ');
  startupLog('INFO', `Starting OpenFactory (${details})`);
  process.on('uncaughtException', (e) => {
    startupLog('ERROR', `Crashed with an uncaught error during stage "${stage}": ${explain(e)}\n${(e as Error)?.stack ?? ''}`);
    process.exit(1);
  });
  process.on('unhandledRejection', (e) => {
    startupLog('ERROR', `Unhandled promise rejection during stage "${stage}": ${explain(e)}\n${(e as Error)?.stack ?? ''}`);
  });
  process.on('exit', (code) => {
    if (code !== 0 && !errorLogged) startupLog('ERROR', `Process exited with code ${code}.`);
  });
}

/**
 * Worker del modo cluster: no escribe "Starting OpenFactory" (lo hace el proceso principal),
 * pero sí deja la causa si se cae. "worker ... crashed" va en minúsculas para que los scripts
 * de control no lo tomen como el último evento del servidor completo: el principal lo reemplaza.
 */
export function beginWorker(): void {
  startedAt = Date.now();
  stage = 'init';
  process.on('uncaughtException', (e) => {
    startupLog('ERROR', `Cluster worker crashed with an uncaught error during stage "${stage}": ${explain(e)}\n${(e as Error)?.stack ?? ''}`);
    process.exit(1);
  });
  process.on('unhandledRejection', (e) => {
    startupLog('ERROR', `Unhandled promise rejection in cluster worker during stage "${stage}": ${explain(e)}\n${(e as Error)?.stack ?? ''}`);
  });
}

export function startupReady(message: string): void {
  stage = 'running';
  startupLog('INFO', `${message} (started in ${((Date.now() - startedAt) / 1000).toFixed(1)} s)`);
}

/** Error de configuración: el mensaje ya dice qué hacer, sin traza. */
export class StartupConfigError extends Error {}

export function startupFailed(e: unknown): void {
  // La traza solo se agrega cuando el error no es uno de los conocidos.
  const known = e instanceof StartupConfigError || explain(e) !== (e as Error)?.message;
  const stack = !known && e instanceof Error && e.stack ? `\n${e.stack}` : '';
  startupLog('ERROR', `Startup failed. Stage: ${stage}. Cause: ${explain(e)}${stack}`);
}

export function currentStage(): string { return stage; }
