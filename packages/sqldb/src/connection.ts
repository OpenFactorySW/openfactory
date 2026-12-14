import { clusterSubscribe, knex as knexFactory, type HandlerContext, type Knex, type Platform } from '@openfactory/core';
import type { ConnectionInfo, Driver } from './drivers/common.ts';
import { sqliteDriver } from './drivers/sqlite.ts';
import { mysqlDriver } from './drivers/mysql.ts';
import { pgsqlDriver, setPgTypeParsers } from './drivers/pgsql.ts';
import { sqlsrvDriver } from './drivers/sqlsrv.ts';
import { oracleDriver } from './drivers/oracle.ts';
import { firebirdDriver } from './drivers/firebird.ts';
import { db2Driver } from './drivers/db2.ts';
import { informixDriver } from './drivers/informix.ts';
import { sqlanywhereDriver } from './drivers/sqlanywhere.ts';
import { readConnection } from './config.ts';
import { SchemaManager } from './schema.ts';

export const DRIVERS: Record<string, Driver> = {
  sqlite: sqliteDriver, mysql: mysqlDriver, pgsql: pgsqlDriver,
  // MemSQL / SingleStore usa el protocolo y el catálogo de MySQL.
  memsql: { ...mysqlDriver, name: 'memsql' },
  sqlsrv: sqlsrvDriver, oracle: oracleDriver, firebird: firebirdDriver, ibmdb2: db2Driver, informix: informixDriver, sqlanywhere: sqlanywhereDriver,
};

/** Conexión abierta de un servicio SQL con su esquema en caché. */
export interface SqlConnection {
  serviceId: number;
  serviceName: string;
  driver: Driver;
  db: Knex;
  schemaName: string;
  schema: SchemaManager;
  maxRecords: number;
  allowUpsert: boolean;
}

interface Entry { key: string; conn: SqlConnection }

/**
 * Una conexión (pool knex) por servicio, reutilizada entre peticiones.
 * Se cierra cuando el servicio cambia o se borra (ServiceManager.purge).
 */
export class ConnectionManager {
  private pools = new Map<string, Entry>();

  constructor(private platform: Platform) {
    platform.services.onPurge((name) => { void this.close(name); });
    // Otro proceso del modo cluster cambió el esquema de un servicio (_schema).
    clusterSubscribe('sqldb-schema-refresh', (serviceId) => {
      for (const { conn } of this.pools.values()) if (conn.serviceId === Number(serviceId)) conn.schema.refreshLocal();
    });
  }

  async get(info: { id: number; name: string; type: string }, ctx: HandlerContext): Promise<SqlConnection> {
    const driver = DRIVERS[info.type];
    if (!driver) throw new Error(`Driver SQL no soportado: ${info.type}`);
    const { conn: rawConn, local } = await readConnection(ctx.db, info.id, info.type, this.platform.config.appKey);
    // Los valores de conexión pueden ser lookups: {host}, {db_password}...
    const conn: ConnectionInfo = { ...rawConn };
    for (const [k, v] of Object.entries(conn)) {
      if (typeof v === 'string' && v.includes('{')) (conn as Record<string, unknown>)[k] = ctx.session.replaceLookups(v, true);
    }
    const key = JSON.stringify(conn);
    const name = info.name.toLowerCase();
    const max = Number.parseInt(String(local.max_records ?? ''), 10);
    const maxRecords = !Number.isNaN(max) && max > 0 ? max : this.platform.config.maxRecordsReturned;
    const cached = this.pools.get(name);
    if (cached && cached.key === key) {
      cached.conn.maxRecords = maxRecords;
      cached.conn.allowUpsert = !!local.allow_upsert;
      return cached.conn;
    }
    if (cached) await cached.conn.db.destroy().catch(() => undefined);
    if (driver.name === 'pgsql') await setPgTypeParsers();
    if (driver.prepare) await driver.prepare();
    const db = knexFactory(driver.knexConfig(conn));
    const schemaName = driver.defaultSchema(conn);
    const sc: SqlConnection = {
      serviceId: info.id, serviceName: name, driver, db, schemaName,
      schema: new SchemaManager(db, driver, schemaName, info.id, this.platform.db),
      maxRecords, allowUpsert: !!local.allow_upsert,
    };
    this.pools.set(name, { key, conn: sc });
    return sc;
  }

  async close(name?: string): Promise<void> {
    const entries = name ? [[name, this.pools.get(name)] as const] : [...this.pools.entries()];
    for (const [n, e] of entries) {
      if (!e) continue;
      this.pools.delete(n);
      await e.conn.db.destroy().catch(() => undefined);
    }
  }
}
