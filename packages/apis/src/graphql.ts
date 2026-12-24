import {
  GraphQLBoolean, GraphQLFloat, GraphQLID, GraphQLInt, GraphQLList, GraphQLNonNull, GraphQLObjectType, GraphQLScalarType,
  GraphQLSchema, GraphQLString, graphql, printSchema, valueFromASTUntyped,
  type GraphQLFieldConfig, type GraphQLFieldConfigMap, type GraphQLOutputType,
} from 'graphql';
import {
  BadRequestException, BaseRestService, NotFoundException, ServiceResponse, toBool, type HandlerContext, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { catalogEntry } from '@openfactory/system';
import { call, configHandler, errorText, required, settings, type ConfigSpec } from './common.ts';

/**
 * Servicio GraphQL (tipo "graphql"), propio de OpenFactory, con dos modos:
 *  - database: publica las tablas de uno o varios servicios de base de datos como un esquema GraphQL (consultas
 *    con filtros, relaciones belongs_to/has_many y mutaciones). Cada consulta se resuelve con llamadas internas a
 *    {db}/_table con la sesión de quien llama, así que valen sus roles y los scripts de eventos de las tablas.
 *  - remote: reenvía las consultas a una API GraphQL externa (con encabezados configurables).
 * POST /api/v2/{servicio} con { query, variables, operationName }; GET ?query=... y GET {servicio}/schema (SDL).
 */

export const GRAPHQL_SPEC: ConfigSpec = {
  fields: ['mode', 'services', 'read_only', 'max_limit', 'url', 'headers', 'timeout'],
  integers: ['max_limit', 'timeout'],
  booleans: ['read_only'],
  lists: ['services'],
  objects: ['headers'],
  defaults: { mode: 'database', max_limit: 1000, timeout: 30 },
  validate(cfg) {
    if (!['database', 'remote'].includes(String(cfg.mode))) throw new BadRequestException('Mode must be database or remote.');
    if (cfg.mode === 'database') required(cfg, 'services', 'At least one database service');
    if (cfg.mode === 'remote') {
      required(cfg, 'url', 'URL');
      if (!/^https?:\/\//.test(String(cfg.url))) throw new BadRequestException('URL must start with http:// or https://.');
    }
  },
};

const JSONScalar = new GraphQLScalarType({
  name: 'JSON',
  description: 'Any JSON value.',
  coerceOutputValue: (v) => v,
  coerceInputValue: (v) => v,
  coerceInputLiteral: (node) => valueFromASTUntyped(node),
});

const name = (s: string): string => {
  const n = s.replace(/[^_a-zA-Z0-9]/g, '_');
  return /^[_a-zA-Z]/.test(n) ? n : `_${n}`;
};
const pascal = (s: string): string => name(s).split('_').filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join('') || 'T';

function scalarFor(type: string): GraphQLScalarType {
  switch (type) {
    case 'id': case 'integer': case 'bigint': case 'smallint': case 'reference': case 'user_id': case 'user_id_on_create': case 'user_id_on_update':
      return /bigint/.test(type) ? GraphQLString : GraphQLInt;
    case 'float': case 'double': case 'decimal': case 'money': return GraphQLFloat;
    case 'boolean': return GraphQLBoolean;
    case 'json': case 'array': case 'object': return JSONScalar;
    default: return GraphQLString;
  }
}

interface TableInfo { service: string; table: string; fields: Row[]; related: Row[]; pk: string | null }

/** Lee las tablas y sus esquemas con la sesión de quien llama (las tablas sin acceso no aparecen). */
async function loadTables(ctx: HandlerContext, services: string[]): Promise<TableInfo[]> {
  const out: TableInfo[] = [];
  for (const svc of services) {
    const list = await call(ctx, 'GET', `${svc}/_schema`);
    if (list.status >= 400) throw new BadRequestException(`Can not read the tables of '${svc}': ${errorText(list.content, list.status)}`);
    const names = (((list.content as Row)?.resource ?? []) as Row[]).map((r) => String(r.name));
    // De a 8 en paralelo para no saturar la base.
    for (let i = 0; i < names.length; i += 8) {
      const part = await Promise.all(names.slice(i, i + 8).map((t) => call(ctx, 'GET', `${svc}/_schema/${encodeURIComponent(t)}`)));
      part.forEach((r, j) => {
        if (r.status >= 400) return;
        const d = r.content as Row;
        const pk = Array.isArray(d.primary_key) && d.primary_key.length === 1 ? String(d.primary_key[0]) : null;
        out.push({ service: svc, table: names[i + j], fields: (d.field ?? []) as Row[], related: (d.related ?? []) as Row[], pk });
      });
    }
  }
  return out;
}

/** Junta en una sola consulta (filtro IN) las búsquedas de relaciones de un mismo nivel. */
class Batcher {
  private pending = new Map<string, { svc: string; table: string; field: string; keys: Set<unknown>; waiters: { key: unknown; resolve: (r: Row[]) => void; reject: (e: Error) => void }[] }>();
  constructor(private ctx: HandlerContext, private max: number) {}
  load(svc: string, table: string, field: string, key: unknown): Promise<Row[]> {
    const id = `${svc}|${table}|${field}`;
    let p = this.pending.get(id);
    if (!p) {
      p = { svc, table, field, keys: new Set(), waiters: [] };
      this.pending.set(id, p);
      const batch = p;
      queueMicrotask(() => { this.pending.delete(id); void this.run(batch); });
    }
    p.keys.add(key);
    return new Promise((resolve, reject) => { p!.waiters.push({ key, resolve, reject }); });
  }
  private async run(b: { svc: string; table: string; field: string; keys: Set<unknown>; waiters: { key: unknown; resolve: (r: Row[]) => void; reject: (e: Error) => void }[] }) {
    try {
      const vals = [...b.keys].map((k) => (typeof k === 'number' ? String(k) : `'${String(k).replace(/'/g, "''")}'`));
      const r = await call(this.ctx, 'GET', `${b.svc}/_table/${encodeURIComponent(b.table)}`, undefined, {
        filter: `${b.field} IN (${vals.join(',')})`, fields: '*', limit: this.max * Math.max(1, vals.length),
      });
      if (r.status >= 400) throw new Error(errorText(r.content, r.status));
      const rows = ((r.content as Row)?.resource ?? []) as Row[];
      for (const w of b.waiters) w.resolve(rows.filter((x) => String(x[b.field]) === String(w.key)));
    } catch (e) { for (const w of b.waiters) w.reject(e as Error); }
  }
}

interface GqlContext { ctx: HandlerContext; batcher: Batcher }

function buildSchema(tables: TableInfo[], readOnly: boolean, maxLimit: number): GraphQLSchema {
  const multi = new Set(tables.map((t) => t.service)).size > 1;
  const key = (svc: string, table: string) => `${svc}.${table}`;
  const byKey = new Map(tables.map((t) => [key(t.service, t.table), t]));
  const fieldName = (t: TableInfo) => name(multi ? `${t.service}_${t.table}` : t.table);
  const types = new Map<string, GraphQLObjectType>();
  const used = new Set<string>();
  const listArgs = {
    filter: { type: GraphQLString, description: 'SQL-like filter, e.g. "total > 10 AND status = \'open\'".' },
    order: { type: GraphQLString, description: 'e.g. "name ASC" or "created DESC".' },
    limit: { type: GraphQLInt },
    offset: { type: GraphQLInt },
  };
  const limitOf = (v: unknown) => Math.min(Math.max(Number(v ?? maxLimit) || maxLimit, 1), maxLimit);

  for (const t of tables) {
    let tn = pascal(multi ? `${t.service}_${t.table}` : t.table);
    while (used.has(tn) || ['Query', 'Mutation', 'JSON'].includes(tn)) tn += '_';
    used.add(tn);
    types.set(key(t.service, t.table), new GraphQLObjectType({
      name: tn,
      description: `Table ${t.table} of service ${t.service}.`,
      fields: () => {
        const f: GraphQLFieldConfigMap<Row, GqlContext> = {};
        for (const c of t.fields) {
          const n = name(String(c.name));
          if (f[n]) continue;
          const sc = scalarFor(String(c.type));
          const ft: GraphQLOutputType = c.is_primary_key ? new GraphQLNonNull(sc) : sc;
          f[n] = { type: ft, description: c.description ? String(c.description) : undefined, resolve: (r) => r[String(c.name)] };
        }
        for (const rel of t.related) {
          const target = byKey.get(key(t.service, String(rel.ref_table)));
          const targetType = target ? types.get(key(target.service, target.table)) : undefined;
          const rn = name(String(rel.name));
          if (!target || !targetType || f[rn]) continue;
          if (rel.type === 'belongs_to') {
            f[rn] = {
              type: targetType,
              resolve: async (r, _a, c: GqlContext) => {
                const v = r[String(rel.field)];
                if (v === null || v === undefined) return null;
                return (await c.batcher.load(target.service, target.table, String(rel.ref_field), v))[0] ?? null;
              },
            };
          } else if (rel.type === 'has_many') {
            f[rn] = {
              type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(targetType))),
              args: { limit: { type: GraphQLInt } },
              resolve: async (r, a: Row, c: GqlContext) => {
                const v = r[String(rel.field)];
                if (v === null || v === undefined) return [];
                return (await c.batcher.load(target.service, target.table, String(rel.ref_field), v)).slice(0, limitOf(a.limit));
              },
            };
          }
        }
        return f;
      },
    }));
  }

  const query: GraphQLFieldConfigMap<unknown, GqlContext> = {};
  const mutation: GraphQLFieldConfigMap<unknown, GqlContext> = {};
  const path = (t: TableInfo) => `${t.service}/_table/${encodeURIComponent(t.table)}`;
  const check = (r: { status: number; content: unknown }) => { if (r.status >= 400) throw new Error(errorText(r.content, r.status)); return r.content as Row; };
  for (const t of tables) {
    const type = types.get(key(t.service, t.table))!;
    const fn = fieldName(t);
    query[fn] = {
      type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(type))),
      description: `Records of ${t.service}/${t.table}.`,
      args: listArgs,
      resolve: async (_s, a: Row, c) => (check(await call(c.ctx, 'GET', path(t), undefined, {
        fields: '*', filter: a.filter ?? undefined, order: a.order ?? undefined, limit: limitOf(a.limit), offset: a.offset ?? undefined,
      })).resource ?? []) as Row[],
    } as GraphQLFieldConfig<unknown, GqlContext>;
    query[`${fn}_count`] = {
      type: new GraphQLNonNull(GraphQLInt),
      args: { filter: listArgs.filter },
      resolve: async (_s, a: Row, c) => Number((check(await call(c.ctx, 'GET', path(t), undefined, { filter: a.filter ?? undefined, count_only: true })) as unknown) ?? 0),
    };
    if (t.pk) {
      query[`${fn}_by_pk`] = {
        type,
        args: { id: { type: new GraphQLNonNull(GraphQLID) } },
        resolve: async (_s, a: Row, c) => {
          const r = await call(c.ctx, 'GET', `${path(t)}/${encodeURIComponent(String(a.id))}`, undefined, { fields: '*' });
          if (r.status === 404) return null;
          return check(r);
        },
      };
    }
    if (readOnly) continue;
    mutation[`insert_${fn}`] = {
      type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(type))),
      args: { records: { type: new GraphQLNonNull(new GraphQLList(new GraphQLNonNull(JSONScalar))) } },
      resolve: async (_s, a: Row, c) => (check(await call(c.ctx, 'POST', path(t), { resource: a.records }, { fields: '*' })).resource ?? []) as Row[],
    };
    if (t.pk) {
      mutation[`update_${fn}`] = {
        type,
        args: { id: { type: new GraphQLNonNull(GraphQLID) }, set: { type: new GraphQLNonNull(JSONScalar), description: 'Fields to change.' } },
        resolve: async (_s, a: Row, c) => check(await call(c.ctx, 'PATCH', `${path(t)}/${encodeURIComponent(String(a.id))}`, a.set, { fields: '*' })),
      };
      mutation[`delete_${fn}`] = {
        type,
        args: { id: { type: new GraphQLNonNull(GraphQLID) } },
        resolve: async (_s, a: Row, c) => check(await call(c.ctx, 'DELETE', `${path(t)}/${encodeURIComponent(String(a.id))}`, undefined, { fields: '*' })),
      };
    }
  }
  if (!Object.keys(query).length) query._empty = { type: GraphQLString, description: 'No tables are available to you.', resolve: () => null };
  return new GraphQLSchema({
    query: new GraphQLObjectType({ name: 'Query', fields: query }),
    mutation: Object.keys(mutation).length ? new GraphQLObjectType({ name: 'Mutation', fields: mutation }) : undefined,
  });
}

/** Esquemas por servicio y rol (cada rol ve sus tablas); se olvidan al editar el servicio o a los 5 minutos. */
const schemas = new Map<string, { at: number; schema: Promise<GraphQLSchema> }>();
export function purgeGraphqlSchemas(svc?: string): void {
  // Una tabla nueva en cualquier base puede cambiar el esquema: se olvidan todos.
  void svc;
  schemas.clear();
}

export class GraphqlService extends BaseRestService {
  private async schemaFor(cfg: Row): Promise<GraphQLSchema> {
    const s = this.ctx.session;
    const k = `${this.info.name}|${s.isSysAdmin ? 'admin' : s.role?.id ?? 'none'}|${JSON.stringify(cfg)}`;
    const hit = schemas.get(k);
    if (hit && Date.now() - hit.at < 300_000) return hit.schema;
    const schema = loadTables(this.ctx, (cfg.services as string[]) ?? []).then((t) => buildSchema(t, toBool(cfg.read_only ?? false), Number(cfg.max_limit) || 1000));
    schemas.set(k, { at: Date.now(), schema });
    schema.catch(() => schemas.delete(k));
    return schema;
  }

  private params(): { query: string; variables: Row | null; operationName: string | null } {
    const p = (this.request.payload && typeof this.request.payload === 'object' ? this.request.payload : {}) as Row;
    const query = String(p.query ?? this.request.param('query') ?? '');
    let variables = (p.variables ?? this.request.param('variables') ?? null) as Row | string | null;
    if (typeof variables === 'string') { try { variables = JSON.parse(variables) as Row; } catch { throw new BadRequestException('variables must be JSON.'); } }
    return { query, variables: variables as Row | null, operationName: (p.operationName ?? this.request.param('operationName') ?? null) as string | null };
  }

  protected async handleGET(): Promise<unknown> {
    if (this.request.paramBool('as_access_list')) return { resource: await this.accessList(this.ctx) };
    const res = this.resourcePath.toLowerCase();
    const cfg = await settings(this.ctx, this.info.id, GRAPHQL_SPEC);
    if (res === 'schema') {
      if (cfg.mode === 'remote') {
        const r = await this.remote(cfg, { query: INTROSPECTION });
        return r;
      }
      return new ServiceResponse(printSchema(await this.schemaFor(cfg)), 200, 'text/plain');
    }
    if (res) throw new NotFoundException(`Resource '${this.resourcePath}' not found for service '${this.info.name}'.`);
    if (!this.params().query) {
      return { resource: [{ name: 'schema', label: 'Schema', description: 'GraphQL schema (SDL). Send queries with POST {query, variables}.' }] };
    }
    // GET solo para consultas (no mutaciones), como recomienda GraphQL over HTTP.
    return this.execute(cfg, true);
  }

  protected async handlePOST(): Promise<unknown> {
    if (this.resourcePath) throw new NotFoundException(`Resource '${this.resourcePath}' not found for service '${this.info.name}'.`);
    const cfg = await settings(this.ctx, this.info.id, GRAPHQL_SPEC);
    return this.execute(cfg, false);
  }

  private async execute(cfg: Row, onlyQuery: boolean): Promise<unknown> {
    const { query, variables, operationName } = this.params();
    if (!query.trim()) throw new BadRequestException('Send a GraphQL "query".');
    if (onlyQuery && /^\s*mutation\b/.test(query)) throw new BadRequestException('Mutations must use POST.');
    if (cfg.mode === 'remote') return this.remote(cfg, { query, variables, operationName });
    const schema = await this.schemaFor(cfg);
    const result = await graphql({
      schema, source: query, variableValues: variables ?? undefined, operationName: operationName ?? undefined,
      contextValue: { ctx: this.ctx, batcher: new Batcher(this.ctx, Number(cfg.max_limit) || 1000) } satisfies GqlContext,
      maxTokens: 20_000,
    });
    return JSON.parse(JSON.stringify(result)) as Row;
  }

  private async remote(cfg: Row, body: Row): Promise<unknown> {
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/graphql-response+json, application/json' };
    for (const [k, v] of Object.entries((cfg.headers as Row | null) ?? {})) headers[k] = String(v);
    let r: Response;
    try {
      r = await fetch(String(cfg.url), { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout((Number(cfg.timeout) || 30) * 1000) });
    } catch (e) {
      return new ServiceResponse({ error: { code: 502, message: `GraphQL server not reachable: ${(e as Error).message}` } }, 502);
    }
    const text = await r.text();
    try { return new ServiceResponse(JSON.parse(text), r.status); } catch { return new ServiceResponse({ error: { code: 502, message: text.slice(0, 500) } }, 502); }
  }
}

const INTROSPECTION = '{ __schema { queryType { name } mutationType { name } types { name kind description fields { name } } } }';

export function graphqlServiceType(): ServiceTypeDef {
  const e = catalogEntry('graphql');
  return {
    name: 'graphql', label: e?.label ?? 'GraphQL', description: e?.description ?? '', group: e?.group ?? 'API', singleton: false,
    dependenciesRequired: null, subscriptionRequired: null, serviceDefinitionEditable: false,
    config: configHandler('graphql', GRAPHQL_SPEC),
    factory: (info: ServiceInfo) => new GraphqlService(info),
  };
}
