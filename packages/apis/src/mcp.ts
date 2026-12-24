import {
  BaseRestService, ServiceResponse, toBool, type HandlerContext, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { catalogEntry, serviceDoc } from '@openfactory/system';
import { call, configHandler, errorText, required, settings, type ConfigSpec } from './common.ts';

/**
 * Servidor MCP (Model Context Protocol, tipo "mcp"), propio de OpenFactory: publica servicios de OpenFactory como
 * herramientas para agentes de IA (Claude, ChatGPT, Cursor...). Transporte Streamable HTTP sin estado en
 * POST /api/v2/{servicio}: JSON-RPC 2.0 con respuesta JSON. Acepta los clientes con handshake (initialize,
 * versiones 2025-03-26 a 2025-11-25) y los sin estado de 2026-07-28 (server/discover y _meta en cada petición).
 *
 * Herramientas: por cada base de datos, listar tablas, ver una tabla y consultar, crear, actualizar y borrar
 * registros; por cada otro servicio, una herramienta "{servicio}_request" con sus rutas. Cada herramienta llama a
 * la API con la sesión de quien llama (su API key y su rol), así que solo ve y cambia lo que el rol permite.
 */

export const MCP_SPEC: ConfigSpec = {
  fields: ['services', 'read_only', 'instructions', 'max_records'],
  lists: ['services'],
  booleans: ['read_only'],
  integers: ['max_records'],
  defaults: { read_only: true, max_records: 100 },
  validate(cfg) { required(cfg, 'services', 'At least one service'); },
};

const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const STATELESS_VERSIONS = ['2026-07-28'];
const ALL_VERSIONS = [...STATELESS_VERSIONS, ...LEGACY_VERSIONS];
const META = 'io.modelcontextprotocol/';

interface Tool { name: string; title?: string; description: string; inputSchema: Row; annotations?: Row; run(args: Row): Promise<{ status: number; content: unknown }> }

class RpcError extends Error { constructor(public code: number, message: string, public data?: unknown) { super(message); } }

function canSee(ctx: HandlerContext, service: string): boolean {
  const s = ctx.session;
  if (s.isSysAdmin) return true;
  return (s.role?.services ?? []).some((a) => !!a.verb_mask && (!a.service || String(a.service).toLowerCase() === service.toLowerCase()));
}

const toolName = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);

export class McpService extends BaseRestService {
  private cfg: Row = {};

  private async tools(): Promise<Tool[]> {
    const ctx = this.ctx;
    const ro = toBool(this.cfg.read_only ?? true);
    const max = Math.min(Math.max(Number(this.cfg.max_records) || 100, 1), 1000);
    const out: Tool[] = [];
    for (const svcName of (this.cfg.services as string[]) ?? []) {
      const row = (await ctx.db('service').where('name', svcName.toLowerCase()).first()) as Row | undefined;
      if (!row || !toBool(row.is_active)) continue;
      // Solo los servicios a los que el rol de quien llama tiene acceso.
      if (!canSee(ctx, String(row.name))) continue;
      const type = ctx.platform.services.getServiceType(String(row.type));
      const n = String(row.name);
      const about = `${row.label || n}${row.description ? `: ${row.description}` : ''}`;
      if (type?.group === 'Database') {
        const t = (s: string) => `${n}/_table/${encodeURIComponent(s)}`;
        const table = { type: 'string', description: 'Table name.' };
        out.push(
          { name: toolName(`${n}_list_tables`), title: `List tables (${n})`, description: `List the tables of the database "${about}".`, inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true },
            run: () => call(ctx, 'GET', `${n}/_schema`) },
          { name: toolName(`${n}_describe_table`), title: `Describe table (${n})`, description: `Columns, types, primary key and relationships of a table of "${about}".`,
            inputSchema: { type: 'object', properties: { table }, required: ['table'] }, annotations: { readOnlyHint: true },
            run: (a) => call(ctx, 'GET', `${n}/_schema/${encodeURIComponent(String(a.table))}`) },
          { name: toolName(`${n}_query`), title: `Query records (${n})`,
            description: `Read records of a table of "${about}". Filters use SQL-like syntax: "status = 'open' AND total > 10", "name LIKE 'A%'", "id IN (1,2)". At most ${max} records per call; use offset to page.`,
            inputSchema: { type: 'object', properties: {
              table, filter: { type: 'string' }, fields: { type: 'string', description: 'Comma-separated columns (default: all).' },
              order: { type: 'string', description: 'e.g. "created DESC".' }, limit: { type: 'integer', minimum: 1, maximum: max }, offset: { type: 'integer', minimum: 0 },
              related: { type: 'string', description: 'Relationships to include, comma-separated (see describe_table).' },
            }, required: ['table'] }, annotations: { readOnlyHint: true },
            run: (a) => call(ctx, 'GET', t(String(a.table)), undefined, {
              filter: a.filter, fields: a.fields || '*', order: a.order, related: a.related, offset: a.offset,
              limit: Math.min(Math.max(Number(a.limit ?? max) || max, 1), max), include_count: true,
            }) },
        );
        if (!ro) {
          out.push(
            { name: toolName(`${n}_create_records`), title: `Create records (${n})`, description: `Insert records into a table of "${about}". Returns the new records.`,
              inputSchema: { type: 'object', properties: { table, records: { type: 'array', items: { type: 'object' }, minItems: 1 } }, required: ['table', 'records'] },
              annotations: { readOnlyHint: false, destructiveHint: false },
              run: (a) => call(ctx, 'POST', t(String(a.table)), { resource: a.records }, { fields: '*' }) },
            { name: toolName(`${n}_update_records`), title: `Update records (${n})`, description: `Change records of a table of "${about}". Each record must include its primary key; only the given fields change.`,
              inputSchema: { type: 'object', properties: { table, records: { type: 'array', items: { type: 'object' }, minItems: 1 } }, required: ['table', 'records'] },
              annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
              run: (a) => call(ctx, 'PATCH', t(String(a.table)), { resource: a.records }, { fields: '*' }) },
            { name: toolName(`${n}_delete_records`), title: `Delete records (${n})`, description: `Delete records of a table of "${about}" by primary key.`,
              inputSchema: { type: 'object', properties: { table, ids: { type: 'array', items: { type: ['string', 'integer'] }, minItems: 1 } }, required: ['table', 'ids'] },
              annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
              run: (a) => call(ctx, 'DELETE', t(String(a.table)), undefined, { ids: (a.ids as unknown[]).join(',') }) },
          );
        }
        continue;
      }
      // Otro servicio: una herramienta genérica con la lista de sus rutas (de su documento OpenAPI).
      let routes = '';
      try {
        const doc = await serviceDoc(row, ctx);
        const lines: string[] = [];
        for (const [p, ops] of Object.entries((doc.paths ?? {}) as Record<string, Row>)) {
          for (const [verb, op] of Object.entries(ops)) {
            if (verb === 'parameters' || (ro && verb !== 'get')) continue;
            lines.push(`${verb.toUpperCase()} ${p}${(op as Row)?.summary ? ` - ${(op as Row).summary}` : ''}`);
          }
        }
        routes = lines.slice(0, 60).join('\n');
      } catch { /* sin documento */ }
      out.push({
        name: toolName(`${n}_request`), title: `Call ${row.label || n}`,
        description: `Call the "${about}" service (${type?.label ?? row.type}) of OpenFactory.${routes ? `\nPaths (relative to the service):\n${routes}` : ''}`,
        inputSchema: { type: 'object', properties: {
          method: { type: 'string', enum: ro ? ['GET'] : ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
          path: { type: 'string', description: 'Path under the service, e.g. "" or "chat" or "_table/orders".' },
          params: { type: 'object', description: 'Query string parameters.', additionalProperties: { type: ['string', 'number', 'boolean'] } },
          body: { description: 'JSON body for POST, PUT and PATCH.' },
        }, required: ['method'] },
        annotations: { readOnlyHint: ro },
        run: (a) => {
          const method = String(a.method ?? 'GET').toUpperCase();
          if (ro && method !== 'GET') return Promise.resolve({ status: 403, content: { error: { message: 'This MCP server is read-only.' } } });
          const p = String(a.path ?? '').replace(/^\/+/, '');
          if (p.includes('..')) return Promise.resolve({ status: 400, content: { error: { message: 'Invalid path.' } } });
          return call(ctx, method, p ? `${n}/${p}` : n, a.body, (a.params as Row | undefined) ?? undefined);
        },
      });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  private serverInfo(): Row {
    return { name: `openfactory-${this.info.name}`, title: this.info.label || this.info.name, version: this.ctx.platform.config.version };
  }

  private instructions(): string {
    return String(this.cfg.instructions || `Tools to read${toBool(this.cfg.read_only ?? true) ? '' : ' and change'} data through the OpenFactory API (${(this.cfg.services as string[]).join(', ')}). Start with the *_list_tables and *_describe_table tools before querying a database.`);
  }

  /** Atiende un mensaje JSON-RPC; devuelve null para las notificaciones. */
  private async rpc(msg: Row): Promise<Row | null> {
    const id = msg.id;
    const isNotification = id === undefined || id === null;
    const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Row;
    const meta = (params._meta ?? {}) as Row;
    const reqVersion = meta[`${META}protocolVersion`] as string | undefined;
    const reply = (result: Row) => ({ jsonrpc: '2.0', id, result: { resultType: 'complete', ...result, _meta: { [`${META}serverInfo`]: this.serverInfo() } } });
    try {
      if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') throw new RpcError(-32600, 'Invalid Request');
      if (reqVersion && !ALL_VERSIONS.includes(reqVersion)) throw new RpcError(-32022, 'Unsupported protocol version', { supported: ALL_VERSIONS, requested: reqVersion });
      if (msg.method.startsWith('notifications/')) return null;
      switch (msg.method) {
        case 'initialize': {
          const asked = String(params.protocolVersion ?? '');
          return reply({
            protocolVersion: LEGACY_VERSIONS.includes(asked) ? asked : LEGACY_VERSIONS[0],
            capabilities: { tools: { listChanged: false } }, serverInfo: this.serverInfo(), instructions: this.instructions(),
          });
        }
        case 'server/discover':
          return reply({ supportedVersions: ALL_VERSIONS, capabilities: { tools: {} }, instructions: this.instructions(), ttlMs: 60_000, cacheScope: 'private' });
        case 'ping':
          return reply({});
        case 'tools/list': {
          const tools = (await this.tools()).map(({ run: _r, ...t }) => t);
          return reply({ tools, ttlMs: 60_000, cacheScope: 'private' });
        }
        case 'tools/call': {
          const tool = (await this.tools()).find((t) => t.name === params.name);
          if (!tool) throw new RpcError(-32602, `Unknown tool: ${String(params.name)}`);
          const args = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Row;
          for (const r of (tool.inputSchema.required as string[] | undefined) ?? []) {
            if (args[r] === undefined || args[r] === null || args[r] === '') throw new RpcError(-32602, `Missing argument: ${r}`);
          }
          const r = await tool.run(args);
          const ok = r.status < 400;
          const text = ok ? JSON.stringify(r.content ?? null, null, 1) : `Error ${r.status}: ${errorText(r.content, r.status)}`;
          return reply({
            content: [{ type: 'text', text: text.length > 200_000 ? `${text.slice(0, 200_000)}\n…(truncated)` : text }],
            ...(ok && r.content && typeof r.content === 'object' ? { structuredContent: r.content } : {}),
            isError: !ok,
          });
        }
        case 'resources/list': return reply({ resources: [], ttlMs: 60_000, cacheScope: 'private' });
        case 'resources/templates/list': return reply({ resourceTemplates: [], ttlMs: 60_000, cacheScope: 'private' });
        case 'prompts/list': return reply({ prompts: [], ttlMs: 60_000, cacheScope: 'private' });
        default: throw new RpcError(-32601, `Method not found: ${msg.method}`);
      }
    } catch (e) {
      if (isNotification) return null;
      const err = e instanceof RpcError ? e : new RpcError(-32603, (e as Error).message);
      return { jsonrpc: '2.0', id, error: { code: err.code, message: err.message, ...(err.data !== undefined ? { data: err.data } : {}) } };
    }
  }

  protected async handlePOST(): Promise<unknown> {
    if (this.resourcePath) return new ServiceResponse({ error: { code: 404, message: `Send MCP messages to /api/v2/${this.info.name}.` } }, 404);
    this.cfg = await settings(this.ctx, this.info.id, MCP_SPEC);
    const p = this.request.payload;
    if (Array.isArray(p)) {
      const out = (await Promise.all(p.map((m) => this.rpc((m ?? {}) as Row)))).filter(Boolean);
      return out.length ? out : new ServiceResponse(null, 202);
    }
    if (!p || typeof p !== 'object') return new ServiceResponse({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
    const r = await this.rpc(p as Row);
    return r ?? new ServiceResponse(null, 202);
  }

  /** Sin flujo de notificaciones del servidor: GET responde 405, como pide Streamable HTTP. */
  protected async handleGET(): Promise<unknown> {
    if (this.request.paramBool('as_access_list')) return { resource: await this.accessList(this.ctx) };
    if (this.request.paramBool('tools')) {
      // Ayuda para la administración: la lista de herramientas que vería un agente con esta sesión.
      this.cfg = await settings(this.ctx, this.info.id, MCP_SPEC);
      return { resource: (await this.tools()).map((t) => ({ name: t.name, description: t.description.split('\n')[0] })) };
    }
    return new ServiceResponse({ error: { code: 405, message: 'This MCP server uses Streamable HTTP without a server stream: send JSON-RPC messages with POST.' } }, 405, 'application/json', { Allow: 'POST' });
  }

  protected async handleDELETE(): Promise<unknown> { return new ServiceResponse(null, 405, undefined, { Allow: 'POST' }); }
}

export function mcpServiceType(): ServiceTypeDef {
  const e = catalogEntry('mcp');
  return {
    name: 'mcp', label: e?.label ?? 'MCP Server', description: e?.description ?? '', group: e?.group ?? 'API', singleton: false,
    dependenciesRequired: null, subscriptionRequired: null, serviceDefinitionEditable: false,
    config: configHandler('mcp', MCP_SPEC),
    factory: (info: ServiceInfo) => new McpService(info),
  };
}

