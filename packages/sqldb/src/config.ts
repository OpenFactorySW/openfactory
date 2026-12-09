import {
  BadRequestException, decrypt, encrypt, toBool,
  type ConfigHandler, type HandlerContext, type Knex, type Row,
} from '@openfactory/core';
import { catalogEntry } from '@openfactory/system';
import type { ConnectionInfo } from './drivers/common.ts';

/**
 * Configuración de servicios SQL en sql_db_config, con el mismo formato que df-sqldb:
 * la conexión va en una columna JSON, usuario y contraseña cifrados con APP_KEY,
 * y la contraseña se devuelve enmascarada.
 */

export const PROTECTION_MASK = '**********';

const BASE_FIELDS = ['host', 'port', 'database', 'username', 'password', 'schema'];
export const CONNECTION_FIELDS: Record<string, string[]> = {
  sqlite: ['database'],
  mysql: [...BASE_FIELDS, 'charset', 'collation', 'timezone', 'modes', 'strict', 'unix_socket'],
  pgsql: [...BASE_FIELDS, 'charset', 'sslmode', 'timezone', 'application_name'],
  memsql: [...BASE_FIELDS, 'charset', 'collation', 'timezone', 'modes', 'strict', 'unix_socket'],
  sqlsrv: [...BASE_FIELDS, 'charset', 'appname', 'encrypt', 'trust_server_certificate'],
  oracle: [...BASE_FIELDS, 'service_name', 'sid', 'tns', 'charset'],
  firebird: ['host', 'port', 'database', 'username', 'password', 'charset'],
  ibmdb2: [...BASE_FIELDS, 'protocol', 'security'],
  informix: [...BASE_FIELDS, 'server', 'protocol', 'db_locale', 'client_locale'],
  sqlanywhere: [...BASE_FIELDS, 'server', 'charset'],
};
const ENCRYPTED = new Set(['username', 'password']);
const JSON_COLS = ['options', 'attributes', 'statements'];

function parse(v: unknown): unknown {
  if (typeof v !== 'string') return v ?? null;
  try { return JSON.parse(v); } catch { return v; }
}

function fieldsOf(type: string): string[] { return CONNECTION_FIELDS[type] ?? BASE_FIELDS; }

async function localConfig(db: Knex, serviceId: number): Promise<Row> {
  const s = await db('service').select('config').where('id', serviceId).first();
  const v = parse(s?.config);
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {};
}

async function setLocalConfig(db: Knex, serviceId: number, local: Row): Promise<void> {
  await db('service').where('id', serviceId).update({ config: JSON.stringify(Object.keys(local).length ? local : []) });
}

/**
 * Lee la conexión. Si el servicio se creó cuando su tipo aún no tenía manejador de configuración,
 * los datos quedaron en service.config: se mueven a sql_db_config (cifrados) la primera vez.
 */
async function readRow(db: Knex, serviceId: number, type: string, appKey: string): Promise<Row | undefined> {
  const row = (await db('sql_db_config').where('service_id', serviceId).first()) as Row | undefined;
  if (row) return row;
  const local = await localConfig(db, serviceId);
  const fields = fieldsOf(type);
  if (!fields.some((f) => local[f] !== undefined && local[f] !== null && local[f] !== '')) return undefined;
  const conn: Row = {};
  const rest: Row = {};
  for (const [k, v] of Object.entries(local)) {
    if (fields.includes(k)) {
      if (k === 'password' && v === PROTECTION_MASK) continue;
      conn[k] = ENCRYPTED.has(k) && v != null && v !== '' ? encrypt(String(v), appKey) : v;
    } else if (JSON_COLS.includes(k) || ['cache_enabled', 'cache_ttl', 'service_id'].includes(k)) {
      // se descartan de la config local
    } else rest[k] = v;
  }
  const migrated = {
    service_id: serviceId, connection: JSON.stringify(conn),
    options: local.options != null ? JSON.stringify(local.options) : null,
    attributes: local.attributes != null ? JSON.stringify(local.attributes) : null,
    statements: local.statements != null ? JSON.stringify(local.statements) : null,
  };
  await db('sql_db_config').insert(migrated);
  await setLocalConfig(db, serviceId, rest);
  return migrated;
}

function decryptValue(v: unknown, appKey: string): unknown {
  if (typeof v !== 'string' || !v) return v;
  try { return decrypt(v, appKey); } catch { return v; }
}

/** Conexión sin enmascarar, para conectarse. */
export async function readConnection(db: Knex, serviceId: number, type: string, appKey: string): Promise<{ conn: ConnectionInfo; local: Row }> {
  const row = await readRow(db, serviceId, type, appKey);
  const raw = (parse(row?.connection) ?? {}) as Row;
  const conn: Row = {};
  for (const f of fieldsOf(type)) conn[f] = ENCRYPTED.has(f) ? decryptValue(raw[f], appKey) : raw[f];
  for (const c of JSON_COLS) conn[c] = parse(row?.[c]);
  return { conn: conn as ConnectionInfo, local: await localConfig(db, serviceId) };
}

export function sqlConfigHandler(type: string): ConfigHandler {
  return {
    async load(serviceId, ctx) {
      const appKey = ctx.platform.config.appKey;
      const row = await readRow(ctx.db, serviceId, type, appKey);
      const raw = (parse(row?.connection) ?? {}) as Row;
      const out: Row = { service_id: serviceId };
      for (const c of JSON_COLS) out[c] = parse(row?.[c]) ?? null;
      for (const f of fieldsOf(type)) {
        let v: unknown = raw[f] ?? null;
        if (f === 'password' && v != null && v !== '') v = PROTECTION_MASK;
        else if (ENCRYPTED.has(f)) v = decryptValue(v, appKey);
        out[f] = v;
      }
      const local = await localConfig(ctx.db, serviceId);
      const cache = await ctx.db('service_cache_config').where('service_id', serviceId).first();
      out.cache_enabled = cache ? toBool(cache.cache_enabled) : false;
      out.cache_ttl = cache ? Number(cache.cache_ttl) : 0;
      out.allow_upsert = toBool(local.allow_upsert);
      const max = Number.parseInt(String(local.max_records ?? ''), 10);
      out.max_records = Number.isNaN(max) ? false : max;
      return out;
    },

    async save(serviceId, config, ctx) {
      const appKey = ctx.platform.config.appKey;
      const existing = await readRow(ctx.db, serviceId, type, appKey);
      const conn = (parse(existing?.connection) ?? {}) as Row;
      for (const f of fieldsOf(type)) {
        if (!(f in config)) continue;
        let v = config[f];
        if (f === 'password' && v === PROTECTION_MASK) continue;
        if (v === '') v = null;
        conn[f] = ENCRYPTED.has(f) && v != null ? encrypt(String(v), appKey) : v;
      }
      if (type === 'sqlite') {
        if (!conn.database) throw new BadRequestException('Database connection information must contain at least database name.');
      } else if (type === 'oracle') {
        if (!conn.tns && (!conn.host || !(conn.database || conn.service_name || conn.sid))) {
          throw new BadRequestException('Database connection information must contain at least host and database name.');
        }
      } else if (!conn.database || (!conn.host && !conn.unix_socket)) {
        throw new BadRequestException('Database connection information must contain at least host and database name.');
      }
      const data: Row = { connection: JSON.stringify(conn) };
      for (const c of JSON_COLS) if (c in config) data[c] = config[c] == null || config[c] === '' ? null : JSON.stringify(config[c]);
      if (existing) await ctx.db('sql_db_config').where('service_id', serviceId).update(data);
      else await ctx.db('sql_db_config').insert({ service_id: serviceId, ...data });

      if ('cache_enabled' in config || 'cache_ttl' in config) {
        const cache = { cache_enabled: toBool(config.cache_enabled) ? 1 : 0, cache_ttl: Number(config.cache_ttl ?? 0) || 0 };
        const has = await ctx.db('service_cache_config').where('service_id', serviceId).first();
        if (has) await ctx.db('service_cache_config').where('service_id', serviceId).update(cache);
        else await ctx.db('service_cache_config').insert({ service_id: serviceId, ...cache });
      }
      const local = await localConfig(ctx.db, serviceId);
      if ('allow_upsert' in config) local.allow_upsert = toBool(config.allow_upsert);
      if ('max_records' in config) {
        const n = Number.parseInt(String(config.max_records ?? ''), 10);
        if (!Number.isNaN(n) && n > 0) local.max_records = n; else delete local.max_records;
      }
      await setLocalConfig(ctx.db, serviceId, local);
    },

    async remove(serviceId, ctx) {
      await ctx.db('sql_db_config').where('service_id', serviceId).delete();
      await ctx.db('service_cache_config').where('service_id', serviceId).delete();
    },

    async schema() { return (catalogEntry(type)?.config_schema ?? []) as unknown[]; },
  };
}

export type { HandlerContext };
