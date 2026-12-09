import {
  BatchGetItemCommand, BatchWriteItemCommand, CreateTableCommand, DeleteItemCommand, DeleteTableCommand, DescribeTableCommand,
  DynamoDBClient, GetItemCommand, ListTablesCommand, PutItemCommand, ScanCommand, UpdateItemCommand, UpdateTableCommand,
  type AttributeValue, type DynamoDBClientConfig, type ScanCommandInput, type WriteRequest,
} from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import {
  ApiOptions, BadRequestException, InternalServerErrorException, NotFoundException, PlainException, RestException, ValidationException,
  type HandlerContext, type Row, type ServiceInfo,
} from '@openfactory/core';
import type { ConfigTableSpec } from '@openfactory/system';
import { NoSqlService, noSqlServiceType, type NoSqlField } from '../base/service.ts';
import { NoSqlTableResource, optBool, type Extras, type IdInfo } from '../base/table.ts';
import { cleanRecord, interpretRecordValues, isNumeric, isPlainObject, phpEmpty, splitComma, type RecordSet } from '../base/util.ts';

/**
 * Servicio aws_dynamodb (df-aws, Apache-2.0) escrito sobre el SDK v3 de AWS para JavaScript.
 * Tablas de DynamoDB con su clave hash (y de rango); filtros DF traducidos a FilterExpression.
 *
 * Diferencias a propósito con DreamFactory 2.14:
 * - offset salta registros (DreamFactory lo pasa como ExclusiveStartKey numérico y el SDK lo rechaza).
 * - DELETE por ids con fields devuelve los registros borrados (DreamFactory llama a BatchGetItem sin claves).
 * - DELETE con force vacía la tabla (DreamFactory falla con parámetros nulos).
 * Los mensajes de error de AWS siguen la forma de DreamFactory sin copiar el texto de Guzzle.
 */

export const AWS_SPEC: ConfigTableSpec = {
  table: 'aws_config',
  fields: ['key', 'secret', 'region'],
  encrypted: ['key', 'secret'], masked: ['secret'],
};

function validateAws(cfg: Row): void {
  if (phpEmpty(cfg.region)) throw new ValidationException({ region: ['The region field is required.'] });
}

/** Mensaje de error del SDK en la forma de DreamFactory ("Error executing ..."). */
function awsError(e: unknown, op: string, endpoint: string): Error {
  if (e instanceof RestException) return e;
  const err = e as { name?: string; message?: string; $fault?: string };
  const fault = err.$fault === 'server' ? 'server' : 'client';
  return new PlainException(`Error executing "${op}" on "${endpoint}"; AWS HTTP error: ${err.name ?? 'Error'} (${fault}): ${err.message ?? String(e)}`, 500, 500);
}

function awsTypeToType(t: string): string {
  switch (t) {
    case 'N': case 'NS': return 'integer';
    case 'B': case 'BS': return 'binary';
    default: return 'string';
  }
}

/** marshalValue del Marshaler de PHP. */
function marshalValue(v: unknown): AttributeValue {
  return marshall({ v }, { removeUndefinedValues: true, convertClassInstanceToMap: true }).v as AttributeValue;
}

function unmarshalItem(item: Record<string, AttributeValue> | undefined | null): Row {
  if (!item) return {};
  return unmarshall(item) as Row;
}

const LOGICAL = ['&&', 'AND', '||', 'OR', 'NOR', 'XOR', 'NOT'];
const PARSING_ORDER = ['>=', '<=', '!=', '=', '<>', '>', '<', 'GTE', 'LTE', 'NE', 'EQ', 'GT', 'LT', 'NOT IN', 'IN', 'ALL', 'LIKE', 'STARTS WITH', 'ENDS WITH', 'CONTAINS', 'IS NULL', 'IS NOT NULL'];
const NO_VALUE = new Set(['IS NULL', 'IS NOT NULL', 'DOES EXIST', 'DOES NOT EXIST']);
const VALUE_LIST = new Set(['IN', 'NOT IN', 'ALL']);

function padOperator(op: string): string {
  if (/^[A-Za-z]+$/.test(op)) return NO_VALUE.has(op) ? ` ${op}` : ` ${op} `;
  return op;
}

/** localizeOperator de DynamoDbTable (y de BaseDbTableResource). */
function localize(op: string): string {
  switch (op) {
    case 'NE': case '!=': return '<>';
    case 'CONTAINS': case 'STARTS WITH': case 'ENDS WITH': return 'LIKE';
    case '&&': return 'AND';
    case '||': return 'OR';
    case 'EQ': return '=';
    case '<>': return '!=';
    case 'GT': return '>';
    case 'GTE': return '>=';
    case 'LT': return '<';
    case 'LTE': return '<=';
    default: return op;
  }
}

function ipos(h: string, n: string): number { return h.toLowerCase().indexOf(n.toLowerCase()); }

function trimChars(s: string, chars: string): string {
  let a = 0; let b = s.length;
  while (a < b && chars.includes(s[a])) a++;
  while (b > a && chars.includes(s[b - 1])) b--;
  return s.slice(a, b);
}

/** Traduce un filtro DF a FilterExpression de DynamoDB, como parseFilterString de df-aws. */
export class DynamoFilter {
  names: Record<string, string> = {};
  values: Record<string, AttributeValue> = {};
  constructor(private params: Row) {}

  parse(filter0: string): string | null {
    if (!filter0) return null;
    let filter = filter0.trim();
    for (const op of LOGICAL) {
      if (op === 'NOT') {
        if (ipos(filter, 'NOT (') === 0 || ipos(filter, 'NOT(') === 0) {
          const parts = this.parse(filter.slice(3).trim());
          return localize(op) + parts;
        }
      } else {
        filter = filter.replace(new RegExp(`\\)${op.replace(/[|&]/g, '\\$&')}\\(`, 'gi'), `) ${op} (`);
        const padded = `) ${op} (`;
        const pos = ipos(filter, padded);
        if (pos >= 0) {
          const left = this.parse(filter.slice(0, pos).trim() + ')');
          const right = this.parse('(' + filter.slice(pos + padded.length).trim());
          return `${left} ${localize(op)} ${right}`;
        }
      }
    }
    let wrap = false;
    if (filter.startsWith('(') && filter.lastIndexOf(')') === filter.length - 1) { filter = filter.slice(1, -1); wrap = true; }
    const pure = trimChars(filter, '()');
    const pieces = pure ? filter.split(pure) : [filter];
    const leftParen = pieces[0] ? pieces[0] : null;
    let rightParen = pieces[1] ? pieces[1] : null;
    filter = pure;
    for (let sqlOp of PARSING_ORDER) {
      const padded = padOperator(sqlOp);
      const pos = ipos(filter, padded);
      if (pos < 0) continue;
      let field = filter.slice(0, pos).trim();
      let negate = false;
      if (field.includes(' ')) {
        const parts = field.split(' ');
        if (parts.length > 1 && parts[parts.length - 1].toLowerCase() === 'not') { parts.pop(); field = parts.join(' '); negate = true; }
      }
      const infoName = field.toLowerCase();
      let value: unknown = filter.slice(pos + padded.length).trim();
      let v = value as string;
      if (!v.startsWith("'")) {
        const lpc = (v.match(/\(/g) ?? []).length;
        const rpc = (v.match(/\)/g) ?? []).length;
        if (lpc !== 0 && lpc !== rpc) {
          v += ')'.repeat(lpc - rpc);
          let n = lpc - rpc;
          rightParen = (rightParen ?? '').replace(/\)/g, (m) => (n-- > 0 ? '' : m)) || null;
        }
      }
      value = v;
      if (VALUE_LIST.has(sqlOp)) {
        if (v.startsWith('(') && v.lastIndexOf(')') === v.length - 1) {
          const parsed = v.slice(1, -1).split(',').map((each) => this.value(each.trim(), infoName));
          value = `(${parsed.join(',')})`;
        } else throw new BadRequestException('Filter value lists must be wrapped in parentheses.');
      } else if (NO_VALUE.has(sqlOp)) {
        switch (sqlOp) {
          case 'IS NULL': value = null; sqlOp = '='; break;
          case 'IS NOT NULL': value = null; sqlOp = '<>'; break;
          case 'DOES EXIST': this.names[`#${field}`] = field; return `attribute_exists(#${field})`;
          case 'DOES NOT EXIST': this.names[`#${field}`] = field; return `attribute_not_exists(#${field})`;
        }
      } else {
        if (sqlOp === 'CONTAINS') v = `%${v}%`;
        else if (sqlOp === 'STARTS WITH') v = `${v}%`;
        else if (sqlOp === 'ENDS WITH') v = `%${v}`;
        if (['LIKE', 'CONTAINS', 'STARTS WITH', 'ENDS WITH'].includes(sqlOp)) {
          this.names[`#${field}`] = field;
          if (v.endsWith('%')) {
            if (v.startsWith('%')) return `contains(#${field}, ${this.value(trimChars(v, '%'), infoName)})`;
            return `begins_with(#${field}, ${this.value(trimChars(v, '%'), infoName)})`;
          } else if (v.startsWith('%')) {
            throw new BadRequestException('ENDS WITH operator not supported on this service.');
          }
          return `contains(#${field}, ${this.value(v, infoName)})`;
        }
        value = this.value(v, infoName);
      }
      let op = localize(sqlOp);
      if (negate) op = `NOT ${op}`;
      this.names[`#${field}`] = field;
      let out = `#${field} ${op}`;
      if (value !== null && value !== undefined) out += ` ${String(value)}`;
      if (leftParen) out = leftParen + out;
      if (rightParen) out += rightParen;
      return wrap ? `(${out})` : out;
    }
    throw new BadRequestException('Invalid or unparsable filter request.');
  }

  /** parseFilterValue: todos los valores de un campo comparten el marcador :campo (como DreamFactory). */
  private value(raw: string, name: string): string {
    let value: unknown = raw;
    if (typeof value === 'string' && value.startsWith(':') && value in this.params) value = this.params[value];
    if (typeof value === 'string') {
      const s = value;
      if (`'${trimChars(s, "'")}'` === s || `"${trimChars(s, '"')}"` === s) value = s.slice(1, -1);
    }
    if (typeof value === 'string') {
      const s = value;
      if (trimChars(s, '\'"') !== s) value = trimChars(s, '\'"');
      else if (isNumeric(s)) value = Number.isInteger(Number(s)) && String(Number.parseInt(s, 10)) === s.trim() ? Number.parseInt(s, 10) : Number(s);
      else if (s.toLowerCase() === 'true') value = true;
      else if (s.toLowerCase() === 'false') value = false;
    }
    this.values[`:${name}`] = marshalValue(value);
    return `:${name}`;
  }
}

export class DynamoDbService extends NoSqlService {
  static spec = AWS_SPEC;
  protected tableResource() { return DynamoTable as never; }
  private clientCache: { sig: string; client: DynamoDBClient; endpoint: string } | null = null;

  async client(ctx: HandlerContext): Promise<{ client: DynamoDBClient; endpoint: string }> {
    const cfg = await this.config(ctx);
    const region = String(cfg.region || 'us-east-1');
    const conf: DynamoDBClientConfig = { region };
    if (cfg.key && cfg.secret) conf.credentials = { accessKeyId: String(cfg.key), secretAccessKey: String(cfg.secret) };
    const endpoint = (cfg.endpoint as string | undefined) || process.env.AWS_ENDPOINT_URL_DYNAMODB || '';
    if (endpoint) conf.endpoint = endpoint;
    const sig = JSON.stringify([region, cfg.key, cfg.secret, endpoint]);
    if (!this.clientCache || this.clientCache.sig !== sig) {
      this.clientCache = { sig, client: new DynamoDBClient(conf), endpoint: endpoint || `https://dynamodb.${region}.amazonaws.com` };
    }
    return this.clientCache;
  }

  async describe(ctx: HandlerContext, table: string): Promise<Row> {
    const { client, endpoint } = await this.client(ctx);
    try {
      return ((await client.send(new DescribeTableCommand({ TableName: table }))).Table ?? {}) as Row;
    } catch (e) {
      if ((e as Error).name === 'ResourceNotFoundException') throw new NotFoundException(`Table not found for '${table}'.`);
      throw awsError(e, 'DescribeTable', endpoint);
    }
  }

  async tableNames(ctx: HandlerContext): Promise<string[]> {
    const { client, endpoint } = await this.client(ctx);
    const out: string[] = [];
    let start: string | undefined;
    try {
      do {
        const r = await client.send(new ListTablesCommand({ Limit: 100, ExclusiveStartTableName: start }));
        out.push(...(r.TableNames ?? []));
        start = r.LastEvaluatedTableName;
      } while (start);
    } catch (e) { throw awsError(e, 'ListTables', endpoint); }
    return out;
  }

  async tableFields(ctx: HandlerContext, table: string): Promise<NoSqlField[]> {
    const t = await this.describe(ctx, table);
    const keys = (t.KeySchema as Row[] | undefined) ?? [];
    return ((t.AttributeDefinitions as Row[] | undefined) ?? []).map((a) => {
      const dbType = String(a.AttributeType ?? 'S');
      return {
        name: String(a.AttributeName), db_type: dbType, type: awsTypeToType(dbType),
        is_primary_key: keys.some((k) => k.AttributeName === a.AttributeName), auto_increment: false, allow_null: true,
      };
    });
  }

  async tableNative(ctx: HandlerContext, name: string): Promise<unknown> {
    return JSON.parse(JSON.stringify(await this.describe(ctx, name)));
  }

  private async waitFor(ctx: HandlerContext, table: string, exists: boolean): Promise<void> {
    const { client } = await this.client(ctx);
    for (let i = 0; i < 60; i++) {
      try {
        const r = await client.send(new DescribeTableCommand({ TableName: table }));
        if (exists && r.Table?.TableStatus === 'ACTIVE') return;
      } catch (e) {
        if ((e as Error).name === 'ResourceNotFoundException' && !exists) return;
      }
      await new Promise((res) => setTimeout(res, 500));
    }
  }

  async createTable(ctx: HandlerContext, name: string, def: Row): Promise<void> {
    const { client, endpoint } = await this.client(ctx);
    const props: Row = {
      TableName: name,
      AttributeDefinitions: [{ AttributeName: 'id', AttributeType: 'S' }],
      KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
      ProvisionedThroughput: { ReadCapacityUnits: 10, WriteCapacityUnits: 20 },
      ...(isPlainObject(def.native) ? def.native : {}),
    };
    try { await client.send(new CreateTableCommand(props as never)); } catch (e) { throw awsError(e, 'CreateTable', endpoint); }
    await this.waitFor(ctx, name, true);
  }

  async updateTable(ctx: HandlerContext, name: string, def: Row): Promise<void> {
    const { client, endpoint } = await this.client(ctx);
    const props: Row = { TableName: name, ...(isPlainObject(def.native) ? def.native : {}) };
    try { await client.send(new UpdateTableCommand(props as never)); } catch (e) { throw awsError(e, 'UpdateTable', endpoint); }
    await this.waitFor(ctx, name, true);
  }

  async dropTable(ctx: HandlerContext, name: string): Promise<void> {
    const { client, endpoint } = await this.client(ctx);
    try { await client.send(new DeleteTableCommand({ TableName: name })); } catch (e) { throw awsError(e, 'DeleteTable', endpoint); }
    await this.waitFor(ctx, name, false);
  }
}

interface DynIdInfo extends IdInfo { keyType?: string }

export class DynamoTable extends NoSqlTableResource {
  protected get dyn(): DynamoDbService { return this.svc as DynamoDbService; }

  private async conn(): Promise<{ client: DynamoDBClient; endpoint: string }> { return this.dyn.client(this.ctx); }

  private async send<T>(op: string, fn: (c: DynamoDBClient) => Promise<T>): Promise<T> {
    const { client, endpoint } = await this.conn();
    try { return await fn(client); } catch (e) { throw awsError(e, op, endpoint); }
  }

  protected async getIdsInfo(table: string): Promise<DynIdInfo[]> {
    const t = await this.dyn.describe(this.ctx, table);
    const defs = (t.AttributeDefinitions as Row[] | undefined) ?? [];
    return ((t.KeySchema as Row[] | undefined) ?? []).map((k) => {
      const d = defs.find((x) => x.AttributeName === k.AttributeName);
      return { name: String(k.AttributeName), type: String(d?.AttributeType ?? 'S'), required: true, keyType: String(k.KeyType) };
    });
  }

  /** checkForIds de df-aws: valores vacíos no cuentan; N a entero, S a texto. */
  protected checkForIds(record: unknown, idsInfo: IdInfo[], extras: Extras | null, onCreate = false): unknown {
    const cast = (value: unknown, info: IdInfo): unknown => {
      if (info.type === 'N') return Number.parseInt(String(value), 10);
      if (info.type === 'S') return String(value);
      return value;
    };
    let id: unknown = null;
    if (idsInfo.length === 1) {
      const info = idsInfo[0];
      const value = isPlainObject(record) ? record[info.name] : record;
      if (!phpEmpty(value)) id = cast(value, info);
      else if (onCreate && info.required && phpEmpty(extras?.[info.name])) return false;
    } else if (idsInfo.length > 1) {
      const ids: Row = {};
      for (const info of idsInfo) {
        const value = isPlainObject(record) ? record[info.name] : record;
        if (!phpEmpty(value)) ids[info.name] = cast(value, info);
        else if (onCreate && info.required && phpEmpty(extras?.[info.name])) return false;
      }
      id = ids;
    }
    if (!phpEmpty(id)) return id;
    return onCreate ? [] : false;
  }

  private buildKey(record: Row, remove = false): Record<string, AttributeValue> {
    const keys: Record<string, AttributeValue> = {};
    for (const info of this.tableIdsInfo) {
      const value = record[info.name];
      if (remove) delete record[info.name];
      if (phpEmpty(value)) throw new BadRequestException('Identifying field(s) not found in record.');
      keys[info.name] = info.type === 'N' ? { N: String(value) } : { S: String(value) };
    }
    return keys;
  }

  private static projection(fields: unknown, idFields: string[] | null = null): string | undefined {
    if (fields === '*') return undefined;
    if (phpEmpty(fields)) return idFields && idFields.length ? idFields.join(',') : undefined;
    return Array.isArray(fields) ? fields.join(',') : String(fields);
  }

  private idFields(extras: Extras): string[] {
    return (extras.id_fields as string[] | undefined) ?? this.tableIdsInfo.map((i) => i.name);
  }

  async retrieveRecordsByFilter(table: string, filter: unknown, params: Row, extras: Extras): Promise<RecordSet> {
    const scan: ScanCommandInput = { TableName: table };
    const projection = DynamoTable.projection(extras[ApiOptions.FIELDS]);
    if (projection) scan.ProjectionExpression = projection;
    let f = typeof filter === 'string' ? filter : '';
    f = this.ctx.session.replaceLookups(f, false) as string;
    const parser = new DynamoFilter(interpretRecordValues(params ?? {}, this.ctx.session));
    const parsed = parser.parse(f);
    if (parsed) {
      scan.FilterExpression = parsed;
      if (Object.keys(parser.names).length) scan.ExpressionAttributeNames = parser.names;
      if (Object.keys(parser.values).length) scan.ExpressionAttributeValues = parser.values;
    }
    let limit = Number.parseInt(String(extras[ApiOptions.LIMIT] ?? 0), 10) || 0;
    const max = this.maxRecords();
    if (limit < 1 || limit > max) limit = max;
    const offset = Number.parseInt(String(extras[ApiOptions.OFFSET] ?? 0), 10) || 0;
    try {
      const { client } = await this.conn();
      // DreamFactory manda el offset como ExclusiveStartKey; aquí se leen offset + limit y se saltan los primeros.
      const items: Record<string, AttributeValue>[] = [];
      let scanned = 0;
      let last: Record<string, AttributeValue> | undefined;
      do {
        const r = await client.send(new ScanCommand({ ...scan, Limit: offset + limit - items.length, ExclusiveStartKey: last }));
        items.push(...(r.Items ?? []));
        scanned += r.ScannedCount ?? 0;
        last = r.LastEvaluatedKey;
      } while (offset > 0 && last && items.length < offset + limit);
      const rows = items.slice(offset).map((i) => unmarshalItem(i));
      const nextKey = unmarshalItem(last);
      const next = Object.values(nextKey)[0];
      const needMore = limit > 0 ? scanned - offset > limit : false;
      const out: RecordSet = { rows };
      if (optBool(extras, ApiOptions.INCLUDE_COUNT) || needMore || (next !== undefined && next !== null && next !== '')) {
        out.meta = { count: scanned };
        if (next !== undefined && next !== null && next !== '') out.meta.next = next;
      }
      return out;
    } catch (e) {
      const { endpoint } = await this.conn();
      throw new InternalServerErrorException(`Failed to filter records from '${table}'.\n${awsError(e, 'Scan', endpoint).message}`);
    }
  }

  protected async addToTransaction(record0: Row | null, id: unknown, extras: Extras, rollback: boolean, cont: boolean): Promise<unknown> {
    const fields = extras[ApiOptions.FIELDS] ?? null;
    const idFields = this.idFields(extras);
    const updates = extras.updates as Row | undefined;
    const table = this.transactionTable;
    let record: Row = record0 ? { ...record0 } : {};
    switch (this.action) {
      case 'POST': {
        const parsed = this.parseRecord(record);
        if (phpEmpty(parsed)) throw new BadRequestException('No valid fields were found in record.');
        await this.send('PutItem', (c) => c.send(new PutItemCommand({
          TableName: table, Item: marshall(parsed, { removeUndefinedValues: true }), ConditionExpression: `attribute_not_exists(${idFields[0]})`,
        })));
        if (rollback) this.addToRollback(this.buildKey({ ...record }));
        return cleanRecord(record, fields, idFields);
      }
      case 'PUT': {
        if (updates && !phpEmpty(updates)) { record = { ...updates, [idFields[0]]: id }; }
        const parsed = this.parseRecord(record, true);
        if (phpEmpty(parsed)) throw new BadRequestException('No valid fields were found in record.');
        const native = marshall(parsed, { removeUndefinedValues: true });
        const upsert = this.svc.upsertAllowed;
        if (!cont && !rollback && !upsert) return this.queue(native as unknown as Row, id);
        const r = await this.send('PutItem', (c) => c.send(new PutItemCommand({
          TableName: table, Item: native, ReturnValues: rollback ? 'ALL_OLD' : 'NONE',
          ...(upsert ? {} : { ConditionExpression: `attribute_exists(${idFields[0]})` }),
        })));
        if (rollback && r.Attributes && Object.keys(r.Attributes).length) this.addToRollback(r.Attributes);
        return cleanRecord(record, fields, idFields);
      }
      case 'PATCH': {
        if (updates && !phpEmpty(updates)) { record = { ...updates, [idFields[0]]: id }; }
        const parsed = this.parseRecord(record, true);
        if (phpEmpty(parsed)) throw new BadRequestException('No valid fields were found in record.');
        const key = this.buildKey(parsed, true);
        const names: Record<string, string> = {};
        const values: Record<string, AttributeValue> = {};
        const expr: string[] = [];
        for (const [name, value] of Object.entries(parsed)) {
          names[`#${name}`] = name;
          values[`:${name}`] = marshalValue(value);
          expr.push(`#${name} = :${name}`);
        }
        const r = await this.send('UpdateItem', (c) => c.send(new UpdateItemCommand({
          TableName: table, Key: key, UpdateExpression: expr.length ? `SET ${expr.join(', ')}` : undefined,
          ExpressionAttributeNames: names, ExpressionAttributeValues: values, ReturnValues: rollback ? 'ALL_OLD' : 'ALL_NEW',
        })));
        if (rollback) {
          this.addToRollback(r.Attributes);
          return cleanRecord({ ...unmarshalItem(r.Attributes), ...(updates ?? {}) }, fields, idFields);
        }
        return cleanRecord(unmarshalItem(r.Attributes), fields, idFields);
      }
      case 'DELETE': {
        if (!cont && !rollback) return this.queue(null, id);
        const key = this.buildKey({ [idFields[0]]: id });
        const r = await this.send('DeleteItem', (c) => c.send(new DeleteItemCommand({ TableName: table, Key: key, ReturnValues: 'ALL_OLD' })));
        if (rollback) this.addToRollback(r.Attributes);
        return cleanRecord(unmarshalItem(r.Attributes), fields, idFields);
      }
      case 'GET': {
        const key = this.buildKey({ [idFields[0]]: id });
        const projection = DynamoTable.projection(fields, idFields);
        const r = await this.send('GetItem', (c) => c.send(new GetItemCommand({
          TableName: table, Key: key, ConsistentRead: true, ...(projection ? { ProjectionExpression: projection } : {}),
        })));
        if (!r.Item || !Object.keys(r.Item).length) throw new NotFoundException('Record not found.');
        return unmarshalItem(r.Item);
      }
    }
    return [];
  }

  /** BatchWriteItem en grupos de 25, reintentando lo que DynamoDB deje sin procesar. */
  private async batchWrite(requests: WriteRequest[]): Promise<void> {
    const table = this.transactionTable;
    for (let i = 0; i < requests.length; i += 25) {
      let pending: WriteRequest[] = requests.slice(i, i + 25);
      for (let tries = 0; pending.length && tries < 10; tries++) {
        const r = await this.send('BatchWriteItem', (c) => c.send(new BatchWriteItemCommand({ RequestItems: { [table]: pending } })));
        pending = r.UnprocessedItems?.[table] ?? [];
      }
    }
  }

  protected async commitTransaction(extras: Extras): Promise<unknown[] | null> {
    if (!this.batchRecords.length && !this.batchIds.length) return null;
    const fields = extras[ApiOptions.FIELDS] ?? null;
    const requireMore = optBool(extras, 'require_more') || extras.require_more === true;
    const idFields = this.idFields(extras);
    const table = this.transactionTable;
    let out: Row[] = [];
    try {
      switch (this.action) {
        case 'POST':
        case 'PUT': {
          const items = this.batchRecords as unknown as Record<string, AttributeValue>[];
          await this.batchWrite(items.map((Item) => ({ PutRequest: { Item } })));
          out = items.map((item) => cleanRecord(unmarshalItem(item), fields, idFields));
          break;
        }
        case 'PATCH':
          throw new BadRequestException('Batch operation not supported for patch.');
        case 'DELETE': {
          const keys = this.batchIds.map((id) => this.buildKey({ [idFields[0]]: id }));
          out = this.batchIds.map((id) => ({ [idFields[0]]: id }));
          if (requireMore) {
            // DreamFactory pasa una lista vacía de claves aquí; se leen los registros que se van a borrar.
            const projection = DynamoTable.projection(fields, idFields);
            const r = await this.send('BatchGetItem', (c) => c.send(new BatchGetItemCommand({
              RequestItems: { [table]: { Keys: keys, ConsistentRead: true, ...(projection ? { ProjectionExpression: projection } : {}) } },
            })));
            out = (r.Responses?.[table] ?? []).map((i) => unmarshalItem(i));
          }
          await this.batchWrite(keys.map((Key) => ({ DeleteRequest: { Key } })));
          break;
        }
      }
    } finally {
      this.batchIds = [];
      this.batchRecords = [];
    }
    return out;
  }

  protected async rollbackTransaction(): Promise<void> {
    if (!this.rollbackRecords.length) return;
    const recs = this.rollbackRecords as Record<string, AttributeValue>[];
    this.rollbackRecords = [];
    if (this.action === 'POST') await this.batchWrite(recs.map((Key) => ({ DeleteRequest: { Key } })));
    else if (['PUT', 'PATCH', 'DELETE'].includes(this.action)) await this.batchWrite(recs.map((Item) => ({ PutRequest: { Item } })));
  }

  /** DreamFactory falla aquí; se borran todos los registros por clave. */
  async truncateTable(table: string): Promise<unknown> {
    this.transactionTable = table;
    this.tableIdsInfo = await this.getIdsInfo(table);
    const names = this.tableIdsInfo.map((i) => i.name);
    const keys: Record<string, AttributeValue>[] = [];
    let last: Record<string, AttributeValue> | undefined;
    do {
      const r = await this.send('Scan', (c) => c.send(new ScanCommand({ TableName: table, ProjectionExpression: names.map((_n, i) => `#k${i}`).join(','), ExpressionAttributeNames: Object.fromEntries(names.map((n, i) => [`#k${i}`, n])), ExclusiveStartKey: last })));
      keys.push(...(r.Items ?? []));
      last = r.LastEvaluatedKey;
    } while (last);
    await this.batchWrite(keys.map((Key) => ({ DeleteRequest: { Key } })));
    return { success: true };
  }
}

void splitComma;

export const DYNAMODB_TYPE = noSqlServiceType('aws_dynamodb', AWS_SPEC, (info: ServiceInfo) => new DynamoDbService(info), validateAws);
