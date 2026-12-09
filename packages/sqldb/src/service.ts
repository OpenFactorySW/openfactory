import {
  BaseRestService, ServiceTypeGroups, type HandlerContext, type ResourceEntry, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { catalogEntry } from '@openfactory/system';
import { sqlConfigHandler } from './config.ts';
import { DRIVERS, type ConnectionManager, type SqlConnection } from './connection.ts';
import { SchemaResource } from './resources/schema.ts';
import { TableResource } from './resources/table.ts';
import { FuncResource, ProcResource } from './resources/routines.ts';

/** Servicio de base de datos SQL (SqlDb de df-sqldb): _schema, _table, _proc y _func. */
export class SqlDbService extends BaseRestService {
  constructor(info: ServiceInfo, private manager: ConnectionManager) { super(info); }

  connection(ctx: HandlerContext): Promise<SqlConnection> {
    return this.manager.get(this.info, ctx);
  }

  resources(): ResourceEntry[] {
    const list: ResourceEntry[] = [
      { name: '_schema', label: 'Schema', description: 'Database schema', factory: SchemaResource as never },
      { name: '_table', label: 'Tables', description: 'Database tables', factory: TableResource as never },
    ];
    if (DRIVERS[this.info.type]?.supportsRoutines) {
      list.push(
        { name: '_proc', label: 'Stored Procedures', description: 'Stored procedures', factory: ProcResource as never },
        { name: '_func', label: 'Stored Functions', description: 'Stored functions', factory: FuncResource as never },
      );
    }
    return list;
  }

  /** Componentes para el editor de roles: recursos y una entrada por tabla. */
  async accessList(ctx: HandlerContext): Promise<string[]> {
    const list = await super.accessList(ctx);
    let tables: string[] = [];
    try {
      tables = await (await this.connection(ctx)).schema.tableNames();
    } catch {
      return list;
    }
    const out: string[] = [];
    for (const item of list) {
      out.push(item);
      const m = /^(_schema|_table)\/\*$/.exec(item);
      if (!m) continue;
      for (const t of tables) {
        if (m[1] === '_table') out.push(`_table/${t}/`, `_table/${t}/*`);
        else out.push(`_schema/${t}`);
      }
    }
    return out;
  }
}

/** Tipos SQL implementados en esta fase. */
export const SQL_TYPES = ['sqlite', 'mysql', 'pgsql', 'memsql', 'sqlsrv', 'oracle', 'firebird', 'ibmdb2', 'informix', 'sqlanywhere'] as const;

export function sqlServiceType(name: string, manager: ConnectionManager): ServiceTypeDef {
  const e = catalogEntry(name);
  return {
    name,
    label: e?.label ?? name,
    description: e?.description ?? `Database service supporting ${name} connections.`,
    group: e?.group ?? ServiceTypeGroups.DATABASE,
    singleton: false,
    dependenciesRequired: e?.dependencies_required ?? null,
    subscriptionRequired: e?.subscription_required ?? null,
    serviceDefinitionEditable: e?.service_definition_editable ?? false,
    config: sqlConfigHandler(name),
    factory: (info: ServiceInfo) => new SqlDbService(info, manager),
  };
}
