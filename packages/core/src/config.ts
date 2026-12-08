import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** Carga un archivo .env sin pisar variables ya definidas (mismo comportamiento que Laravel). */
export function loadEnv(file = resolve(process.cwd(), '.env')): void {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trimStart().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}

function env(name: string, def = ''): string { return process.env[name] ?? def; }
function envInt(name: string, def: number): number { const v = process.env[name]; return v ? Number.parseInt(v, 10) : def; }
function envBool(name: string, def: boolean): boolean {
  const v = process.env[name];
  return v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

export interface DatabaseConfig {
  client: 'sqlite' | 'mysql' | 'pgsql' | 'sqlsrv' | 'oracle';
  database: string;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
}

export interface AppConfig {
  appKey: string;
  jwtSecret: string;
  jwtTtl: number;
  jwtRefreshTtl: number;
  allowForeverSessions: boolean;
  loginAttribute: 'email' | 'username';
  maxRecordsReturned: number;
  confirmCodeTtl: number;
  resourcesWrapper: string;
  alwaysWrapResources: boolean;
  apiRoutePrefix: string;
  escapeErrorMessages: boolean;
  db: DatabaseConfig;
  version: string;
}

export function getConfig(): AppConfig {
  const appKey = env('APP_KEY');
  return {
    appKey,
    // Igual que config/jwt.php: JWT_SECRET o, si no hay, APP_KEY tal cual (con el prefijo base64:).
    jwtSecret: env('JWT_SECRET') || appKey,
    jwtTtl: envInt('DF_JWT_TTL', 60),
    jwtRefreshTtl: envInt('DF_JWT_REFRESH_TTL', 20160),
    allowForeverSessions: envBool('DF_ALLOW_FOREVER_SESSIONS', false),
    loginAttribute: env('DF_LOGIN_ATTRIBUTE', 'email').toLowerCase() === 'username' ? 'username' : 'email',
    maxRecordsReturned: envInt('DB_MAX_RECORDS_RETURNED', 1000),
    confirmCodeTtl: envInt('DF_CONFIRM_CODE_TTL', 1440),
    resourcesWrapper: env('DF_RESOURCE_WRAPPER', 'resource'),
    alwaysWrapResources: envBool('DF_ALWAYS_WRAP_RESOURCES', true),
    apiRoutePrefix: env('DF_API_ROUTE_PREFIX', 'api'),
    escapeErrorMessages: envBool('DF_ESCAPE_ERROR_MESSAGES', false),
    version: '0.1.0',
    db: {
      client: (env('DB_CONNECTION', 'sqlite') as DatabaseConfig['client']),
      database: env('DB_DATABASE', './storage/databases/openfactory.sqlite'),
      host: env('DB_HOST', '127.0.0.1'),
      port: process.env.DB_PORT ? Number(process.env.DB_PORT) : undefined,
      user: env('DB_USERNAME'),
      password: env('DB_PASSWORD'),
    },
  };
}
