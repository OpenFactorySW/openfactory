import { knexRequire } from '@openfactory/core';

/**
 * Cliente knex genérico para motores sin dialecto en knex (Firebird, DB2, Informix, SQL Anywhere).
 *
 * Cada motor aporta un adaptador (conectar, ejecutar, transacciones) y las reglas de su SQL
 * (paginación e INSERT con llave generada). El resto (where, joins, orden, agregados) es SQL estándar
 * y lo arma el compilador base de knex con identificadores entre comillas dobles.
 */

type Row = Record<string, unknown>;

export interface RawResult { rows: Row[]; affected?: number }

export interface RawAdapter<C = unknown> {
  /** Paquete npm del cliente, para el mensaje de error cuando no está instalado. */
  packageName: string;
  connect(settings: Row): Promise<C>;
  close(conn: C): Promise<void>;
  query(conn: C, sql: string, bindings: unknown[]): Promise<RawResult>;
  begin(conn: C): Promise<void>;
  commit(conn: C): Promise<void>;
  rollback(conn: C): Promise<void>;
  /** Llave generada por el último INSERT en esta conexión (Informix, SQL Anywhere). */
  lastId?(conn: C): Promise<unknown>;
}

export interface SqlRules {
  /** fetch: OFFSET n ROWS FETCH NEXT m ROWS ONLY. skipFirst: SELECT SKIP n FIRST m. topStart: SELECT TOP m START AT n+1. */
  paging: 'fetch' | 'skipFirst' | 'topStart';
  /** returning: INSERT ... RETURNING. finalTable: SELECT ... FROM FINAL TABLE (INSERT ...). lastId: consulta aparte. */
  insertId: 'returning' | 'finalTable' | 'lastId';
  /** VALUES sin columnas: "default values" o "values (default)". */
  emptyInsert?: string;
  /** Identificadores sin comillas (Informix por DRDA no acepta comillas dobles sin DELIMIDENT). */
  bareIdentifiers?: boolean;
}

interface KnexCompilerBase {
  single: Row;
  grouped: Row;
  client: { rules: SqlRules };
  builder: unknown;
  bindingsHolder: unknown;
  columns(): string;
  insert(): string | Row;
}

let cache: Map<string, unknown> | null = null;

/** Clase de cliente para knex({ client: Clase }). */
export function customClient(name: string, adapter: RawAdapter, rules: SqlRules): unknown {
  cache ??= new Map();
  const key = name;
  if (cache.has(key)) return cache.get(key);
  const Client = knexRequire('knex/lib/client.js') as new (config: Row) => Row;
  const QueryCompiler = knexRequire('knex/lib/query/querycompiler.js') as new (...a: unknown[]) => KnexCompilerBase;
  const { columnize: columnize_ } = knexRequire('knex/lib/formatter/wrappingFormatter.js') as {
    columnize: (cols: unknown, builder: unknown, client: unknown, holder: unknown) => string;
  };

  const int = (v: unknown): number => Math.max(0, Math.trunc(Number(v) || 0));

  class Compiler extends (QueryCompiler as unknown as new (...a: unknown[]) => KnexCompilerBase) {
    constructor(...a: unknown[]) {
      super(...a);
      (this as unknown as Row)._emptyInsertValue = rules.emptyInsert ?? 'default values';
    }

    limit(): string {
      if (rules.paging !== 'fetch') return '';
      const hasLimit = this.single.limit != null;
      const off = int(this.single.offset);
      if (!hasLimit && !off) return '';
      let sql = `offset ${off} rows`;
      if (hasLimit) sql += ` fetch next ${int(this.single.limit)} rows only`;
      return sql;
    }

    offset(): string { return ''; }

    columns(): string {
      const sql = super.columns();
      if (rules.paging === 'fetch' || !sql) return sql;
      const hasLimit = this.single.limit != null;
      const off = int(this.single.offset);
      if (!hasLimit && !off) return sql;
      let prefix = '';
      if (rules.paging === 'skipFirst') prefix = `${off ? `skip ${off} ` : ''}${hasLimit ? `first ${int(this.single.limit)} ` : ''}`;
      else prefix = `top ${hasLimit ? int(this.single.limit) : 2147483647} ${off ? `start at ${off + 1} ` : ''}`;
      return sql.replace(/^select (distinct )?/i, (m) => m + prefix);
    }

    insert(): string | Row {
      const sql = super.insert();
      const returning = this.single.returning as string[] | string | undefined;
      if (!sql || typeof sql !== 'string' || !returning) return sql;
      const cols = columnize_(returning, this.builder, this.client, this.bindingsHolder);
      if (rules.insertId === 'returning') return { sql: `${sql} returning ${cols}`, returning };
      if (rules.insertId === 'finalTable') return { sql: `select ${cols} from final table (${sql})`, returning };
      return { sql, returning, lastId: true };
    }
  }

  const BaseClient = Client as unknown as new (config: Row) => Row & {
    connectionSettings: Row;
    driver: unknown;
  };

  class CustomClient extends BaseClient {
    constructor(config: Row) {
      super(config);
    }

    _driver(): unknown { return adapter; }

    queryCompiler(builder: unknown, formatter: unknown): unknown { return new Compiler(this, builder, formatter); }

    async acquireRawConnection(): Promise<unknown> { return adapter.connect(this.connectionSettings); }

    async destroyRawConnection(conn: unknown): Promise<void> { await adapter.close(conn); }

    validateConnection(conn: unknown): boolean { return !!conn && !(conn as { __broken?: boolean }).__broken; }

    async _query(conn: unknown, obj: Row): Promise<Row> {
      const sql = String(obj.sql ?? '').trim();
      if (!sql) throw new Error('The query is empty');
      // Las transacciones de knex llegan como texto: se pasan a la API del cliente.
      if (/^BEGIN;?$/i.test(sql)) { await adapter.begin(conn); obj.response = { rows: [] }; return obj; }
      if (/^COMMIT;?$/i.test(sql)) { await adapter.commit(conn); obj.response = { rows: [] }; return obj; }
      if (/^ROLLBACK;?$/i.test(sql)) { await adapter.rollback(conn); obj.response = { rows: [] }; return obj; }
      const bindings = ((obj.bindings as unknown[]) ?? []).map((b) => (typeof b === 'boolean' ? (b ? 1 : 0) : b === undefined ? null : b));
      const res = await adapter.query(conn, sql, bindings);
      if (obj.lastId && adapter.lastId && obj.returning) {
        const id = await adapter.lastId(conn);
        const cols = (Array.isArray(obj.returning) ? obj.returning : [obj.returning]) as string[];
        res.rows = [Object.fromEntries(cols.map((c) => [c, id]))];
      }
      obj.response = res;
      return obj;
    }

    processResponse(obj: Row): unknown {
      const res = (obj.response ?? { rows: [] }) as RawResult;
      const rows = res.rows ?? [];
      switch (obj.method) {
        case 'select': return rows;
        case 'first': return rows[0];
        case 'pluck': return rows.map((r) => r[String(obj.pluck)]);
        case 'insert': return obj.returning ? rows : [res.affected ?? 1];
        case 'update':
        case 'del':
        case 'counter':
          return obj.returning ? rows : res.affected ?? rows.length;
        default: return rows;
      }
    }

    wrapIdentifierImpl(value: string): string {
      if (rules.bareIdentifiers) return value;
      return value !== '*' ? `"${value.replace(/"/g, '""')}"` : '*';
    }

    poolDefaults(): Row { return { min: 0, max: 10, propagateCreateError: true }; }
  }

  // En el prototipo: el constructor de knex los lee antes de que existan los campos de la clase.
  Object.assign(CustomClient.prototype, { rules, dialect: name, driverName: name, _packageName: adapter.packageName });
  cache.set(key, CustomClient);
  return CustomClient;
}
