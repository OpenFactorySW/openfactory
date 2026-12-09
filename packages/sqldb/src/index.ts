import type { Platform } from '@openfactory/core';
import { ConnectionManager } from './connection.ts';
import { SQL_TYPES, sqlServiceType } from './service.ts';

export * from './types.ts';
export * from './config.ts';
export * from './connection.ts';
export * from './schema.ts';
export * from './records.ts';
export * from './ddl.ts';
export * from './service.ts';
export * from './naming.ts';

let manager: ConnectionManager | null = null;

/** Registra los tipos de servicio SQL (SQLite, MySQL/MariaDB y PostgreSQL). Llamar después de registerSystem. */
export function registerSqlDb(platform: Platform): ConnectionManager {
  manager = new ConnectionManager(platform);
  for (const t of SQL_TYPES) platform.services.addType(sqlServiceType(t, manager));
  return manager;
}

/** Cierra todas las conexiones abiertas a bases de servicios. */
export async function closeSqlDb(): Promise<void> {
  await manager?.close();
}
