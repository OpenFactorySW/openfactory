import { Client, types, type ClientOptions } from 'cassandra-driver';
import {
  ApiOptions, BadRequestException, InternalServerErrorException, NotFoundException, RestException, parseFilter, toBool,
  type HandlerContext, type Row, type ServiceInfo,
} from '@openfactory/core';
import type { ConfigTableSpec } from '@openfactory/system';
import { NoSqlService, noSqlServiceType, type NoSqlField } from '../base/service.ts';
import { NoSqlTableResource, optBool, type Extras, type IdInfo } from '../base/table.ts';
import { interpretRecordValues, isPlainObject, phpEmpty, printR, splitComma, type RecordSet } from '../base/util.ts';

/**
 * Servicio cassandra (df-cassandra, Apache-2.0) escrito sobre cassandra-driver de DataStax.
 * Las tablas del keyspace configurado, con su clave primaria real (partición + clustering),
 * filtros DF traducidos a CQL con ALLOW FILTERING y los tipos de Cassandra convertidos como en DreamFactory.
 *
 * Diferencias a propósito con DreamFactory 2.14:
 * - PUT/PATCH/DELETE por id usan IF EXISTS y responden 404 si el registro no existe
 *   (en DreamFactory un UPDATE de CQL crea el registro sin avisar). Con allow_upsert se crea.
 * - Las actualizaciones y borrados por filtro leen primero las claves y operan por clave
 *   (CQL no admite UPDATE/DELETE con un WHERE que no sea la clave primaria).
 * - Un blob se devuelve en base64 (DreamFactory devuelve los bytes crudos y el JSON falla si no son UTF-8).
 * - Varios campos con is_primary_key al crear una tabla forman una clave compuesta.
 * No hay transacciones en Cassandra: rollback no deshace (igual que en DreamFactory).
 */

export const CASSANDRA_SPEC: ConfigTableSpec = {
  table: 'cassandra_config',
  fields: ['hosts', 'port', 'username', 'password', 'keyspace', 'options'],
  encrypted: ['password'], masked: ['password'],
  casts: { port: 'integer', options: 'array' },
};

interface Col { name: string; type: string; kind: string; position: number }

const clients = new Map<string, Client>();

/** Tipo simple de DreamFactory para un tipo de Cassandra (extractSimpleType). */
export function cassandraSimpleType(dbType: string): string {
  const t = dbType.replace(/^frozen<(.*)>$/i, '$1');
  const base = (t.includes('<') ? t.slice(0, t.indexOf('<')) : t).toLowerCase();
  if (base.includes('bool')) return 'boolean';
  if (base === 'decimal') return 'decimal';
  if (base.includes('double')) return 'double';
  if (base.includes('float')) return 'float';
  if (['tinyint', 'smallint', 'int'].includes(base)) return 'integer';
  if (['varint', 'bigint'].includes(base)) return 'bigint';
  if (base.includes('timestamp')) return 'timestamp';
  if (base === 'date') return 'date';
  if (base === 'timeuuid') return 'timeuuid';
  if (base.includes('time')) return 'time';
  if (base.includes('blob')) return 'binary';
  if (base.includes('text')) return 'text';
  if (base === 'uuid') return 'uuid';
  if (['map', 'set', 'list', 'tuple'].includes(base)) return 'array';
  return 'string';
}

/** Tipo de columna CQL para un campo del esquema DF al crear o ampliar una tabla. */
function columnType(f: Row): string {
  if (!phpEmpty(f.db_type)) return String(f.db_type);
  const type = String(f.type ?? 'string').toLowerCase() + String(f.type_extras ?? '');
  switch (type) {
    case 'string': case 'text': return 'text';
    case 'id': case 'integer': return 'int';
    case 'bigint': return 'bigint';
    case 'boolean': return 'boolean';
    case 'binary': return 'blob';
    case 'datetime': return 'timestamp';
    default: return type;
  }
}

function pad(n: number, w = 2): string { return String(n).padStart(w, '0'); }

/** unwrapNativeType de df-cassandra: valores del driver a JSON. */
function toClient(v: unknown, dbType = ''): unknown {
  if (v === null || v === undefined) return null;
  const t = dbType.toLowerCase();
  if (v instanceof types.Uuid) return v.toString();
  if (v instanceof Date) {
    return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())} ${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}:${pad(v.getUTCSeconds())}.${pad(v.getUTCMilliseconds(), 3)}+0000`;
  }
  if (v instanceof types.LocalDate) return v.toString();
  if (v instanceof types.LocalTime) {
    return `${pad(v.hour)}:${pad(v.minute)}:${pad(v.second)}.${pad(v.nanosecond, 9)}`;
  }
  if (Buffer.isBuffer(v)) return v.toString('base64');
  if (v instanceof types.InetAddress || v instanceof types.BigDecimal || v instanceof types.Integer || v instanceof types.Long) return v.toString();
  if (typeof v === 'number' && t === 'float') return String(v);
  const inner = /<(.*)>$/.exec(dbType)?.[1] ?? '';
  if (Array.isArray(v)) return v.map((x) => toClient(x, inner));
  if (v instanceof types.Tuple) return v.values().map((x) => toClient(x));
  if (v instanceof Map) return Object.fromEntries([...v.entries()].map(([k, x]) => [String(toClient(k)), toClient(x)]));
  if (isPlainObject(v)) {
    const vt = inner.includes(',') ? inner.slice(inner.indexOf(',') + 1).trim() : '';
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toClient(x, vt)]));
  }
  return v;
}

/** convertToNativeType de df-cassandra: texto/números del cliente al tipo del driver. */
function toNative(v: unknown, dbType: string): unknown {
  const t = dbType.replace(/^frozen<(.*)>$/i, '$1');
  const base = (t.includes('<') ? t.slice(0, t.indexOf('<')) : t).toLowerCase();
  const inner = t.includes('<') ? t.slice(t.indexOf('<') + 1, -1) : '';
  const s = v === null || v === undefined ? '' : String(v);
  const numeric = typeof v === 'number' || (/^-?\d+(\.\d+)?$/.test(s) && s !== '');
  switch (base) {
    case 'uuid':
      if (!s || s.toLowerCase() === 'uuid()') return types.Uuid.random();
      return types.Uuid.fromString(s);
    case 'timeuuid':
      if (!s || s.toLowerCase() === 'now()') return types.TimeUuid.now();
      if (numeric) return types.TimeUuid.fromDate(new Date(Number(s) * 1000));
      if (/^[0-9a-f-]{36}$/i.test(s)) return types.TimeUuid.fromString(s);
      if (!Number.isNaN(Date.parse(s))) return types.TimeUuid.fromDate(new Date(s));
      throw new BadRequestException('TIME UUID type can only be set with null, or seconds, or valid formatted time.');
    case 'timestamp':
      if (v === null || v === undefined) return null;
      if (numeric) return new Date(Number(s) * 1000);
      if (!s || s.toLowerCase() === 'now()') return new Date();
      {
        // Sin zona horaria se toma UTC (zona por defecto de PHP en DreamFactory).
        const iso = s.replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
        return new Date(/T.*([zZ]|[+-]\d{2}:\d{2})$/.test(iso) || !iso.includes('T') ? iso : `${iso}Z`);
      }
    case 'date':
      if (v === null || v === undefined) return null;
      return numeric ? types.LocalDate.fromDate(new Date(Number(s) * 1000)) : types.LocalDate.fromString(s.slice(0, 10));
    case 'time':
      if (v === null || v === undefined) return null;
      return numeric ? types.LocalTime.fromString(String(v)) : types.LocalTime.fromString(s);
    case 'bigint': case 'counter':
      return v === null || v === undefined ? null : types.Long.fromString(s);
    case 'varint':
      return v === null || v === undefined ? null : types.Integer.fromString(s);
    case 'decimal':
      return v === null || v === undefined ? null : types.BigDecimal.fromString(s);
    case 'float': case 'double': case 'int': case 'smallint': case 'tinyint':
      return v === null || v === undefined || v === '' ? null : Number(v);
    case 'boolean':
      return v === null || v === undefined ? null : toBool(v);
    case 'blob':
      return v === null || v === undefined ? null : Buffer.from(s);
    case 'inet':
      return v === null || v === undefined ? null : types.InetAddress.fromString(s);
    case 'list': case 'set':
      return Array.isArray(v) ? v.map((x) => toNative(x, inner)) : v;
    case 'map': {
      if (!isPlainObject(v)) return v;
      const vt = inner.includes(',') ? inner.slice(inner.indexOf(',') + 1).trim() : 'text';
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toNative(x, vt)]));
    }
    case 'tuple':
      throw new BadRequestException('Tuple data type not currently supported for write.');
    default:
      return v;
  }
}

function quote(name: string): string { return `"${name.replace(/"/g, '""')}"`; }

/** Error del driver como lo vería el cliente (RestException intactas). */
function cqlError(e: unknown, prefix: string): Error {
  if (e instanceof RestException) return e;
  return new InternalServerErrorException(`${prefix}${(e as Error).message}`);
}

type FilterNode = ReturnType<typeof parseFilter>;

/** Traduce el filtro DF (ya analizado) a una condición CQL con parámetros "?". */
function cqlWhere(node: FilterNode, cols: Map<string, Col>, params: unknown[], named: Row): string {
  if (node.k === 'or') throw new BadRequestException('OR is not supported by Cassandra (CQL) filters.');
  if (node.k === 'not') throw new BadRequestException('NOT is not supported by Cassandra (CQL) filters.');
  if (node.k === 'and') return `${cqlWhere(node.l, cols, params, named)} AND ${cqlWhere(node.r, cols, params, named)}`;
  const n = node as Extract<FilterNode, { k: 'cmp' }>;
  const col = cols.get(n.field.toLowerCase());
  if (!col) throw new BadRequestException(`Invalid or unparsable field in filter request: '${n.field}'`);
  const conv = (v: unknown): unknown => {
    if (typeof v === 'string' && v.startsWith(':')) {
      if (v in named) v = named[v];
      else if (v.slice(1) in named) v = named[v.slice(1)];
    }
    return toNative(v, col.type);
  };
  const f = quote(col.name);
  switch (n.op) {
    case 'is null': case 'is not null':
      throw new BadRequestException('IS NULL is not supported by Cassandra (CQL) filters.');
    case 'in': {
      const vals = (n.value as unknown[]).map(conv);
      params.push(...vals);
      return `${f} IN (${vals.map(() => '?').join(', ')})`;
    }
    case 'not in': throw new BadRequestException('NOT IN is not supported by Cassandra (CQL) filters.');
    case 'between': {
      const [a, b] = n.value as unknown[];
      params.push(conv(a), conv(b));
      return `${f} >= ? AND ${f} <= ?`;
    }
    case 'contains': params.push(`%${String(n.value)}%`); return `${f} LIKE ?`;
    case 'starts with': params.push(`${String(n.value)}%`); return `${f} LIKE ?`;
    case 'ends with': params.push(`%${String(n.value)}`); return `${f} LIKE ?`;
    case 'like': params.push(String(n.value)); return `${f} LIKE ?`;
    case 'not like': throw new BadRequestException('NOT LIKE is not supported by Cassandra (CQL) filters.');
    case '!=': throw new BadRequestException('!= is not supported by Cassandra (CQL) filters.');
    default:
      params.push(conv(n.value));
      return `${f} ${n.op} ?`;
  }
}

export class CassandraService extends NoSqlService {
  static spec = CASSANDRA_SPEC;
  protected tableResource() { return CassandraTable as never; }

  async client(ctx: HandlerContext): Promise<{ client: Client; keyspace: string }> {
    const cfg = await this.config(ctx);
    const hosts = splitComma(cfg.hosts);
    const keyspace = String(cfg.keyspace ?? '');
    if (!hosts.length) throw new InternalServerErrorException('No Cassandra host(s) provided in configuration.');
    if (!keyspace) throw new InternalServerErrorException('No Cassandra Keyspace provided in configuration.');
    const opts = (isPlainObject(cfg.options) ? cfg.options : {}) as Row;
    const port = Number(cfg.port) || 9042;
    const sig = JSON.stringify([hosts, port, keyspace, cfg.username, cfg.password, opts]);
    let client = clients.get(sig);
    if (!client) {
      const conf: ClientOptions = {
        contactPoints: hosts, keyspace, protocolOptions: { port },
        localDataCenter: String(opts.local_data_center ?? opts.localDataCenter ?? process.env.CASSANDRA_LOCAL_DC ?? 'datacenter1'),
      };
      if (!phpEmpty(cfg.username) && !phpEmpty(cfg.password)) {
        conf.credentials = { username: String(cfg.username), password: String(cfg.password) };
      }
      const ssl = toBool(opts.ssl ?? opts.tls ?? false) || !phpEmpty(opts.server_cert_path);
      if (ssl) {
        const fs = await import('node:fs');
        conf.sslOptions = {
          rejectUnauthorized: !phpEmpty(opts.server_cert_path),
          ...(opts.server_cert_path ? { ca: [fs.readFileSync(String(opts.server_cert_path))] } : {}),
          ...(opts.client_cert_path ? { cert: fs.readFileSync(String(opts.client_cert_path)) } : {}),
          ...(opts.private_key_path ? { key: fs.readFileSync(String(opts.private_key_path)), passphrase: opts.key_pass_phrase as string | undefined } : {}),
        };
      }
      client = new Client(conf);
      try { await client.connect(); } catch (e) {
        await client.shutdown().catch(() => undefined);
        throw new InternalServerErrorException(`Failed to connect to Cassandra.\n${(e as Error).message}`);
      }
      clients.set(sig, client);
    }
    return { client, keyspace };
  }

  async columns(ctx: HandlerContext, table: string): Promise<Col[]> {
    const { client, keyspace } = await this.client(ctx);
    const r = await client.execute(
      'SELECT column_name, type, kind, position FROM system_schema.columns WHERE keyspace_name = ? AND table_name = ?', [keyspace, table], { prepare: true },
    );
    if (!r.rows.length) throw new NotFoundException(`Table '${table}' does not exist in the database.`);
    const order = (c: Col) => (c.kind === 'partition_key' ? 0 : c.kind === 'clustering' ? 1 : 2);
    return r.rows
      .map((x) => ({ name: String(x.column_name), type: String(x.type), kind: String(x.kind), position: Number(x.position) }))
      .sort((a, b) => order(a) - order(b) || (order(a) < 2 ? a.position - b.position : 0));
  }

  async tableNames(ctx: HandlerContext): Promise<string[]> {
    const { client, keyspace } = await this.client(ctx);
    try {
      const r = await client.execute('SELECT table_name FROM system_schema.tables WHERE keyspace_name = ?', [keyspace], { prepare: true });
      return r.rows.map((x) => String(x.table_name));
    } catch (e) { throw cqlError(e, ''); }
  }

  async tableFields(ctx: HandlerContext, table: string): Promise<NoSqlField[]> {
    return (await this.columns(ctx, table)).map((c) => ({
      name: c.name, db_type: c.type, type: cassandraSimpleType(c.type),
      is_primary_key: c.kind === 'partition_key' || c.kind === 'clustering', allow_null: true,
    }));
  }

  private async run(ctx: HandlerContext, cql: string): Promise<void> {
    const { client } = await this.client(ctx);
    try { await client.execute(cql); } catch (e) { throw cqlError(e, ''); }
  }

  async createTable(ctx: HandlerContext, name: string, def: Row): Promise<void> {
    const { keyspace } = await this.client(ctx);
    const fields = (Array.isArray(def.field) ? def.field : []) as Row[];
    if (!fields.length) throw new BadRequestException(`No valid fields exist in the received table schema for '${name}'.`);
    const pks = fields.filter((f) => toBool(f.is_primary_key)).map((f) => quote(String(f.name)));
    for (const f of fields) {
      if (toBool(f.is_unique) && !toBool(f.is_primary_key)) throw new BadRequestException('Unique constraints are not currently supported for Cassandra.');
    }
    if (!pks.length) throw new BadRequestException('Cassandra tables require a primary key field.');
    const defs = fields.map((f) => `${quote(String(f.name))} ${columnType(f)}${pks.length === 1 && toBool(f.is_primary_key) ? ' PRIMARY KEY' : ''}`);
    if (pks.length > 1) defs.push(`PRIMARY KEY (${pks.join(', ')})`);
    await this.run(ctx, `CREATE TABLE ${quote(keyspace)}.${quote(name)} (${defs.join(', ')})`);
  }

  async updateTable(ctx: HandlerContext, name: string, def: Row): Promise<void> {
    const { keyspace } = await this.client(ctx);
    const existing = new Map((await this.columns(ctx, name)).map((c) => [c.name.toLowerCase(), c]));
    for (const f of (Array.isArray(def.field) ? def.field : []) as Row[]) {
      const fname = String(f.name ?? '');
      if (!fname) continue;
      const cur = existing.get(fname.toLowerCase());
      const table = `${quote(keyspace)}.${quote(name)}`;
      if (!cur) await this.run(ctx, `ALTER TABLE ${table} ADD ${quote(fname)} ${columnType(f)}`);
      else if (!phpEmpty(f.new_name) && f.new_name !== fname) await this.run(ctx, `ALTER TABLE ${table} RENAME ${quote(fname)} TO ${quote(String(f.new_name))}`);
    }
  }

  async dropTable(ctx: HandlerContext, name: string): Promise<void> {
    const { keyspace } = await this.client(ctx);
    await this.run(ctx, `DROP TABLE ${quote(keyspace)}.${quote(name)}`);
  }
}

export class CassandraTable extends NoSqlTableResource {
  protected get cas(): CassandraService { return this.svc as CassandraService; }
  private cols: Col[] = [];

  private async load(table: string): Promise<{ client: Client; from: string; cols: Map<string, Col> }> {
    const { client, keyspace } = await this.cas.client(this.ctx);
    if (!this.cols.length || this.transactionTable !== table) this.cols = await this.cas.columns(this.ctx, table);
    return { client, from: `${quote(keyspace)}.${quote(table)}`, cols: new Map(this.cols.map((c) => [c.name.toLowerCase(), c])) };
  }

  protected async getIdsInfo(table: string, requested: string[] | null): Promise<IdInfo[]> {
    this.cols = await this.cas.columns(this.ctx, table);
    if (requested && requested.length) {
      return requested.map((r) => this.cols.find((c) => c.name.toLowerCase() === r.toLowerCase()))
        .filter((c): c is Col => !!c).map((c) => ({ name: c.name, type: c.type, required: false }));
    }
    // Como en DreamFactory, las columnas de Cassandra no se marcan obligatorias (uuid/timeuuid se generan).
    return this.cols.filter((c) => c.kind === 'partition_key' || c.kind === 'clustering').map((c) => ({ name: c.name, type: c.type, required: false }));
  }

  /** Los ids de Cassandra se convierten con el tipo de la columna al escribir; aquí se dejan como texto/número. */
  protected typecastId(value: unknown): unknown { return value; }

  private select(fields: unknown, cols: Map<string, Col>): string {
    if (fields === '*' ) return '*';
    const list = phpEmpty(fields) ? this.tableIdsInfo.map((i) => i.name) : (Array.isArray(fields) ? (fields as string[]) : splitComma(fields));
    if (!list.length) return '*';
    return list.map((f) => {
      const c = cols.get(f.toLowerCase());
      if (!c) throw new BadRequestException(`Invalid field requested: ${f}`);
      return quote(c.name);
    }).join(', ');
  }

  private rowOut(row: Row, cols: Map<string, Col>): Row {
    const out: Row = {};
    for (const [k, v] of Object.entries(row)) out[k] = toClient(v, cols.get(k.toLowerCase())?.type ?? '');
    return out;
  }

  /** WHERE de un id (simple o compuesto). */
  private idWhere(id: unknown, cols: Map<string, Col>, params: unknown[]): string {
    const names = this.tableIdsInfo.map((i) => i.name);
    const match: Row = isPlainObject(id) ? id : { [names[0]]: id };
    return names.filter((n) => n in match).map((n) => {
      const col = cols.get(n.toLowerCase())!;
      params.push(toNative(match[n], col.type));
      return `${quote(col.name)} = ?`;
    }).join(' AND ');
  }

  private where(filter: unknown, params: Row, extras: Extras, cols: Map<string, Col>, out: unknown[]): string {
    const parts: string[] = [];
    const named = interpretRecordValues(params ?? {}, this.ctx.session);
    const f = typeof filter === 'string' ? (this.ctx.session.replaceLookups(filter, false) as string) : '';
    if (f.trim()) parts.push(cqlWhere(parseFilter(f), cols, out, named));
    const ss = extras.ss_filters as Row | undefined;
    const filters = (ss?.filters as Row[] | undefined) ?? [];
    for (const s of filters) {
      if (phpEmpty(s.name) || phpEmpty(s.operator)) throw new InternalServerErrorException('Invalid server-side filter configuration detected.');
      const op = String(s.operator).toUpperCase();
      const expr = ['IS NULL', 'IS NOT NULL'].includes(op) ? `${String(s.name)} ${op}` : `${String(s.name)} ${op} ${String(s.value ?? '')}`;
      parts.push(cqlWhere(parseFilter(this.ctx.session.replaceLookups(expr, false) as string), cols, out, named));
    }
    return parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
  }

  async retrieveRecordsByFilter(table: string, filter: unknown, params: Row, extras: Extras): Promise<RecordSet | number> {
    try {
      const { client, from, cols } = await this.load(table);
      if (!this.tableIdsInfo.length) this.tableIdsInfo = await this.getIdsInfo(table, null);
      const values: unknown[] = [];
      const where = this.where(filter, params, extras, cols, values);
      let limit = Number.parseInt(String(extras[ApiOptions.LIMIT] ?? 0), 10) || 0;
      const offset = Number.parseInt(String(extras[ApiOptions.OFFSET] ?? 0), 10) || 0;
      const max = this.maxRecords();
      let needLimit = false;
      if (limit < 1 || limit > max) { limit = max; needLimit = true; }
      const countOnly = optBool(extras, ApiOptions.COUNT_ONLY);
      const includeCount = optBool(extras, ApiOptions.INCLUDE_COUNT);
      let count = 0;
      if (countOnly || includeCount || needLimit) {
        const r = await client.execute(`SELECT COUNT(*) FROM ${from}${where} ALLOW FILTERING`, values, { prepare: true });
        count = Number((r.rows[0]?.count as types.Long | undefined)?.toString() ?? 0);
      }
      if (countOnly) return count;
      let order = '';
      const ord = String(extras[ApiOptions.ORDER] ?? '').trim();
      if (ord) {
        if (ord.includes(';')) throw new BadRequestException('Invalid order by clause in request.');
        order = ' ORDER BY ' + ord.split(',').map((p) => {
          const [field, dir] = p.trim().split(/\s+/);
          const c = cols.get(field.toLowerCase());
          if (!c) throw new BadRequestException(`Invalid order by clause in request.`);
          return `${quote(c.name)} ${dir && /^desc$/i.test(dir) ? 'DESC' : 'ASC'}`;
        }).join(', ');
      }
      const cql = `SELECT ${this.select(extras[ApiOptions.FIELDS], cols)} FROM ${from}${where}${order} LIMIT ${limit + offset} ALLOW FILTERING`;
      const r = await client.execute(cql, values, { prepare: true, fetchSize: limit + offset });
      const rows = r.rows.slice(offset).map((x) => this.rowOut(x as unknown as Row, cols));
      const out: RecordSet = { rows };
      const meta: Row = {};
      if (includeCount || needLimit) {
        if (includeCount || count > max) meta.count = count;
        if (count - offset > limit) meta.next = offset + limit;
      }
      if (Object.keys(meta).length) out.meta = meta;
      return out;
    } catch (e) {
      throw cqlError(e, `Failed to retrieve records from '${table}'.\n`);
    }
  }

  private async readOne(id: unknown, fields: unknown): Promise<Row | null> {
    const { client, from, cols } = await this.load(this.transactionTable);
    const values: unknown[] = [];
    const where = this.idWhere(id, cols, values);
    const r = await client.execute(`SELECT ${this.select(fields, cols)} FROM ${from} WHERE ${where} ALLOW FILTERING`, values, { prepare: true });
    return r.rows[0] ? this.rowOut(r.rows[0] as unknown as Row, cols) : null;
  }

  private idOut(id: unknown): Row {
    return isPlainObject(id) ? { ...id } : { [this.tableIdsInfo[0]?.name ?? 'id']: id };
  }

  protected async addToTransaction(record0: Row | null, id: unknown, extras: Extras): Promise<unknown> {
    const fields = extras[ApiOptions.FIELDS] ?? null;
    const requireMore = extras.require_more === true;
    const updates = extras.updates as Row | undefined;
    const { client, from, cols } = await this.load(this.transactionTable);
    const idNames = this.tableIdsInfo.map((i) => i.name);
    const notFound = () => new NotFoundException(`Record with identifier '${printR(id)}' not found.`);
    const exec = async (cql: string, values: unknown[]) => {
      try { return await client.execute(cql, values, { prepare: true }); } catch (e) { throw cqlError(e, ''); }
    };
    switch (this.action) {
      case 'POST': {
        const record = { ...(record0 ?? {}), ...(isPlainObject(id) ? id : {}) };
        const parsed = this.parseRecord(record);
        const names = Object.keys(parsed).filter((k) => cols.has(k.toLowerCase()));
        if (!names.length) throw new BadRequestException('No valid fields were found in record.');
        // Las claves uuid()/now() (o vacías) se generan aquí para poder devolverlas.
        const values = names.map((k) => toNative(parsed[k], cols.get(k.toLowerCase())!.type));
        for (const n of idNames) {
          const c = cols.get(n.toLowerCase())!;
          if (!names.includes(n) && ['uuid', 'timeuuid'].includes(c.type)) { names.push(n); values.push(toNative(null, c.type)); }
        }
        await exec(`INSERT INTO ${from} (${names.map((n) => quote(cols.get(n.toLowerCase())!.name)).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, values);
        const newId: Row = {};
        for (const n of idNames) {
          const i = names.indexOf(n);
          if (i >= 0) newId[n] = toClient(values[i], cols.get(n.toLowerCase())!.type);
        }
        if (requireMore) return (await this.readOne(newId, fields)) ?? newId;
        return newId;
      }
      case 'PUT':
      case 'PATCH': {
        let record: Row = updates && !phpEmpty(updates) ? { ...updates } : { ...(record0 ?? {}) };
        for (const n of idNames) delete record[n];
        record = this.parseRecord(record, true);
        const names = Object.keys(record).filter((k) => cols.has(k.toLowerCase()));
        if (names.length) {
          const values = names.map((k) => toNative(record[k], cols.get(k.toLowerCase())!.type));
          const where = this.idWhere(id, cols, values);
          const upsert = this.svc.upsertAllowed;
          const r = await exec(`UPDATE ${from} SET ${names.map((n) => `${quote(cols.get(n.toLowerCase())!.name)} = ?`).join(', ')} WHERE ${where}${upsert ? '' : ' IF EXISTS'}`, values);
          if (!upsert && r.rows[0] && r.rows[0]['[applied]'] === false) throw notFound();
        }
        if (requireMore) return (await this.readOne(id, fields)) ?? this.idOut(id);
        return this.idOut(id);
      }
      case 'DELETE': {
        let out: Row | null = null;
        if (requireMore) {
          out = await this.readOne(id, fields);
          if (!out) throw notFound();
        }
        const values: unknown[] = [];
        const where = this.idWhere(id, cols, values);
        const r = await exec(`DELETE FROM ${from} WHERE ${where} IF EXISTS`, values);
        if (r.rows[0] && r.rows[0]['[applied]'] === false) throw notFound();
        return out ?? this.idOut(id);
      }
      case 'GET': {
        const row = await this.readOne(id, fields);
        if (!row) throw notFound();
        return row;
      }
    }
    return [];
  }

  protected async commitTransaction(): Promise<unknown[] | null> { return null; }
  protected async rollbackTransaction(): Promise<void> { /* Cassandra no tiene transacciones */ }

  async truncateTable(table: string): Promise<unknown> {
    const { client, from } = await this.load(table);
    try { await client.execute(`TRUNCATE ${from}`); } catch (e) { throw cqlError(e, `Failed to delete records from '${table}'.\n`); }
    return { success: true };
  }
}

export async function purgeCassandra(): Promise<void> {
  const all = [...clients.values()];
  clients.clear();
  await Promise.all(all.map((c) => c.shutdown().catch(() => undefined)));
}

export const CASSANDRA_TYPE = noSqlServiceType('cassandra', CASSANDRA_SPEC, (info: ServiceInfo) => new CassandraService(info));
