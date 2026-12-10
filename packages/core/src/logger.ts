import { createWriteStream, mkdirSync, readdirSync, unlinkSync, type WriteStream } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { format } from 'node:util';

/**
 * Log de la aplicación en storage/logs, como el de DreamFactory (Laravel + Monolog):
 * líneas "[2026-12-10 09:00:00] local.ERROR: mensaje" en dreamfactory.log.
 *
 * APP_LOG: single (un archivo), daily (dreamfactory-AAAA-MM-DD.log, se guardan APP_LOG_MAX_FILES días),
 *          syslog o errorlog (solo consola, sin archivo).
 * APP_LOG_LEVEL: debug, info, notice, warning (por defecto, como DF), error, critical, alert o emergency.
 * APP_LOG_PATH: carpeta de los logs (por defecto {DF_MANAGED_STORAGE_PATH|./storage}/logs, la del servicio "logs").
 */

export const LOG_LEVELS = ['debug', 'info', 'notice', 'warning', 'error', 'critical', 'alert', 'emergency'] as const;
export type LogLevel = typeof LOG_LEVELS[number];

function levelIndex(l: string | undefined): number {
  const i = LOG_LEVELS.indexOf(String(l ?? '').toLowerCase() as LogLevel);
  return i === -1 ? LOG_LEVELS.indexOf('warning') : i;
}

function pad(n: number): string { return String(n).padStart(2, '0'); }
function stamp(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function day(d: Date): string { return stamp(d).slice(0, 10); }

export interface LoggerOptions { mode?: string; level?: string; dir?: string; maxFiles?: number; env?: string; now?: () => Date }

export class AppLogger {
  readonly mode: string;
  readonly minLevel: number;
  readonly dir: string;
  readonly maxFiles: number;
  readonly env: string;
  private now: () => Date;
  private stream: WriteStream | null = null;
  private file = '';
  private dirReady = false;

  constructor(o: LoggerOptions = {}) {
    this.mode = (o.mode ?? process.env.APP_LOG ?? 'single').toLowerCase();
    this.minLevel = levelIndex(o.level ?? process.env.APP_LOG_LEVEL);
    this.dir = resolve(o.dir ?? process.env.APP_LOG_PATH ?? join(process.env.DF_MANAGED_STORAGE_PATH || './storage', 'logs'));
    this.maxFiles = o.maxFiles ?? (Number(process.env.APP_LOG_MAX_FILES) || 5);
    this.env = o.env ?? process.env.APP_ENV ?? 'local';
    this.now = o.now ?? (() => new Date());
  }

  get writesFiles(): boolean { return this.mode === 'single' || this.mode === 'daily'; }

  enabled(level: LogLevel): boolean { return levelIndex(level) >= this.minLevel; }

  /** Archivo actual: dreamfactory.log o dreamfactory-AAAA-MM-DD.log. */
  currentFile(d = this.now()): string {
    return join(this.dir, this.mode === 'daily' ? `dreamfactory-${day(d)}.log` : 'dreamfactory.log');
  }

  log(level: LogLevel, ...args: unknown[]): void {
    if (!this.enabled(level)) return;
    this.always(level, ...args);
  }

  /** Escribe sin mirar APP_LOG_LEVEL (la línea de arranque, para que el archivo exista desde el inicio). */
  always(level: LogLevel, ...args: unknown[]): void {
    if (!this.writesFiles) return;
    const d = this.now();
    const msg = format(...args.map((a) => (a instanceof Error ? a.stack ?? a.message : a)));
    this.write(d, `[${stamp(d)}] ${this.env}.${level.toUpperCase()}: ${msg}\n`);
  }

  debug(...a: unknown[]): void { this.log('debug', ...a); }
  info(...a: unknown[]): void { this.log('info', ...a); }
  notice(...a: unknown[]): void { this.log('notice', ...a); }
  warning(...a: unknown[]): void { this.log('warning', ...a); }
  error(...a: unknown[]): void { this.log('error', ...a); }

  private write(d: Date, line: string): void {
    try {
      const file = this.currentFile(d);
      if (file !== this.file || !this.stream) {
        if (!this.dirReady) { mkdirSync(this.dir, { recursive: true }); this.dirReady = true; }
        this.stream?.end();
        this.file = file;
        this.stream = createWriteStream(file, { flags: 'a' });
        this.stream.on('error', () => { this.stream = null; });
        if (this.mode === 'daily') this.prune();
      }
      this.stream.write(line);
    } catch { /* un log que no se puede escribir no debe tumbar la petición */ }
  }

  /** Modo daily: deja solo los últimos maxFiles archivos (0 = sin límite), como Monolog RotatingFileHandler. */
  private prune(): void {
    if (this.maxFiles <= 0) return;
    try {
      // El archivo de hoy cuenta aunque el stream todavía no lo haya creado.
      const today = basename(this.file);
      const files = [...new Set([...readdirSync(this.dir), today])].filter((f) => /^dreamfactory-\d{4}-\d{2}-\d{2}\.log$/.test(f)).sort();
      for (const f of files.slice(0, Math.max(0, files.length - this.maxFiles))) if (f !== today) unlinkSync(join(this.dir, f));
    } catch { /* sin permisos para borrar: se deja */ }
  }

  async close(): Promise<void> {
    const s = this.stream;
    this.stream = null;
    if (s) await new Promise<void>((r) => s.end(r));
  }
}

let current: AppLogger = new AppLogger({ mode: 'errorlog' });

/** Logger de la aplicación. Hasta que el servidor llama a initLogger solo escribe a consola (nada). */
export function logger(): AppLogger { return current; }

const CONSOLE_LEVELS: [keyof Console, LogLevel][] = [['debug', 'debug'], ['log', 'info'], ['info', 'info'], ['warn', 'warning'], ['error', 'error']];
let consoleHooked = false;

/**
 * Crea el logger con la configuración del entorno y, si `captureConsole`, copia al archivo lo que el
 * servidor escribe en consola (console.error → ERROR, console.warn → WARNING, console.info/log → INFO).
 */
export function initLogger(opts: LoggerOptions & { captureConsole?: boolean } = {}): AppLogger {
  current = new AppLogger(opts);
  if (opts.captureConsole && !consoleHooked) {
    consoleHooked = true;
    for (const [method, level] of CONSOLE_LEVELS) {
      const original = (console[method] as (...a: unknown[]) => void).bind(console);
      (console as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => { original(...args); current.log(level, ...args); };
    }
  }
  return current;
}
