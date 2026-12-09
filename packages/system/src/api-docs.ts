import { readFileSync, existsSync } from 'node:fs';
import {
  BaseRestService, NotFoundException, ServiceTypeGroups,
  type HandlerContext, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { catalogEntry } from './catalog.ts';

/**
 * Servicio api_docs (tipo swagger): documentos OpenAPI 3 por servicio, para la pantalla
 * "API Docs" de la app de administración (df-api-docs-ui).
 * Usa, en este orden: el documento propio del servicio (tabla service_doc) o la plantilla
 * de su tipo generada por DreamFactory 2.14 (catalog/openapi/<tipo>.json).
 */

type Doc = Record<string, unknown> & { paths?: Record<string, Record<string, Row>>; servers?: Row[]; info?: Row; components?: Record<string, Row> };

/** Tipos sin plantilla propia que comparten la de otro tipo (todos los SQL usan la de SQLite). */
const TEMPLATE_ALIAS: Record<string, string> = {
  mysql: 'sqlite', pgsql: 'sqlite', sqlsrv: 'sqlite', oracle: 'sqlite', ibmdb2: 'sqlite', sqlanywhere: 'sqlite',
  firebird: 'sqlite', aws_redshift_db: 'sqlite', snowflake: 'sqlite', informix: 'sqlite',
  aws_s3: 'local_file', azure_blob: 'local_file', ftp_file: 'local_file', sftp_file: 'local_file', webdav_file: 'local_file',
  openstack_object_storage: 'local_file', rackspace_cloud_files: 'local_file', gridfs: 'local_file',
  smtp_email: 'local_email', mailgun_email: 'local_email', mandrill_email: 'local_email', sparkpost_email: 'local_email', aws_ses: 'local_email',
};
/** Tipos SQL con procedimientos almacenados y funciones (_proc y _func). */
const ROUTINE_TYPES = new Set(['mysql', 'pgsql', 'sqlsrv', 'oracle', 'ibmdb2', 'sqlanywhere', 'firebird', 'aws_redshift_db', 'informix']);

function routinePaths(kind: 'proc' | 'func', svc: string): Record<string, Record<string, Row>> {
  const word = kind === 'proc' ? 'StoredProcedure' : 'StoredFunction';
  const label = kind === 'proc' ? 'stored procedure' : 'stored function';
  const ok = { '200': { description: 'Success', content: { 'application/json': { schema: { type: 'object' } } } }, default: { $ref: '#/components/responses/Error' } };
  const nameParam = { name: `${kind === 'proc' ? 'procedure' : 'function'}_name`, description: `Name of the ${label} to call.`, schema: { type: 'string' }, in: 'path', required: true };
  const wrapper = { name: 'wrapper', description: 'Add this wrapper around the expected data set before returning.', schema: { type: 'string' }, in: 'query' };
  return {
    [`/_${kind}`]: {
      get: {
        summary: `Retrieve a list of available ${label}s.`, operationId: `get${svc}${word}s`, tags: [svc.toLowerCase()],
        parameters: [{ name: 'as_list', in: 'query', schema: { type: 'boolean' }, description: 'Return only the names.' }],
        responses: ok,
      },
    },
    [`/_${kind}/{${nameParam.name}}`]: {
      parameters: [nameParam] as unknown as Row,
      get: { summary: `Call a ${label} with parameters in the query string.`, operationId: `call${svc}${word}`, tags: [svc.toLowerCase()], parameters: [wrapper], responses: ok },
      post: {
        summary: `Call a ${label} with parameters in the body.`, operationId: `call${svc}${word}WithParams`, tags: [svc.toLowerCase()], parameters: [wrapper],
        requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { params: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, value: { type: 'string' } } } } } } } } },
        responses: ok,
      },
    },
  };
}

const templates = new Map<string, Doc | null>();
function template(type: string): Doc | null {
  if (!templates.has(type)) {
    const url = new URL(`./catalog/openapi/${type}.json`, import.meta.url);
    templates.set(type, existsSync(url) ? (JSON.parse(readFileSync(url, 'utf8')) as Doc) : null);
  }
  const t = templates.get(type);
  return t ? (structuredClone(t) as Doc) : null;
}

/** camelize() de DreamFactory: "api_docs" -> "ApiDocs". */
function camelize(s: string): string {
  return s.split(/[_\-\s]+/).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join('');
}

const prefix = (ctx: HandlerContext) => `/${ctx.platform.config.apiRoutePrefix}/v2`;

function emptyDoc(svc: Row, ctx: HandlerContext): Doc {
  return {
    openapi: '3.0.0',
    servers: [{ url: `${prefix(ctx)}/${svc.name}`, description: '' }],
    info: { title: svc.label, description: svc.description ?? '', version: '2.0' },
    paths: {},
  };
}

/** Documento OpenAPI de un servicio. */
export async function serviceDoc(svc: Row, ctx: HandlerContext): Promise<Doc> {
  const custom = await ctx.db('service_doc').where('service_id', svc.id as number).first().catch(() => null);
  if (custom?.content) {
    try {
      const doc = JSON.parse(String(custom.content)) as Doc;
      doc.servers ??= [{ url: `${prefix(ctx)}/${svc.name}`, description: '' }];
      return doc;
    } catch { /* YAML u otro formato: se usa la plantilla */ }
  }
  const type = String(svc.type);
  const doc = template(type) ?? (TEMPLATE_ALIAS[type] ? template(TEMPLATE_ALIAS[type]) : null);
  if (!doc) return emptyDoc(svc, ctx);
  if (ROUTINE_TYPES.has(type)) {
    const from0 = camelize(String(doc['x-template-service'] ?? type));
    doc.paths = { ...(doc.paths ?? {}), ...routinePaths('proc', from0), ...routinePaths('func', from0) };
  }
  const from = camelize(String(doc['x-template-service'] ?? svc.type));
  const to = camelize(String(svc.name));
  delete doc['x-template-service'];
  doc.servers = [{ url: `${prefix(ctx)}/${svc.name}`, description: '' }];
  doc.info = { ...(doc.info ?? {}), title: svc.label, description: svc.description ?? '' };
  for (const ops of Object.values(doc.paths ?? {})) {
    for (const op of Object.values(ops)) {
      if (op && typeof op === 'object' && typeof op.operationId === 'string') op.operationId = op.operationId.replace(from, to);
      if (op && typeof op === 'object' && Array.isArray(op.tags)) op.tags = [String(svc.name)];
    }
  }
  return doc;
}

/** Une los documentos de todos los servicios visibles, con las rutas prefijadas por servicio. */
async function combinedDoc(services: Row[], ctx: HandlerContext): Promise<Doc> {
  const out: Doc = {
    openapi: '3.0.0',
    servers: [{ url: prefix(ctx), description: '' }],
    info: { title: 'OpenFactory', description: 'Combined API documentation of all services.', version: '2.0' },
    paths: {},
    components: {},
  };
  for (const svc of services) {
    const d = await serviceDoc(svc, ctx);
    for (const [p, ops] of Object.entries(d.paths ?? {})) out.paths![`/${svc.name}${p === '/' ? '' : p}`] = ops;
    for (const [section, items] of Object.entries(d.components ?? {})) {
      out.components![section] = { ...(out.components![section] ?? {}), ...(items as Row) };
    }
    for (const k of ['security', 'tags']) if (d[k] && !out[k]) out[k] = d[k];
  }
  return out;
}

export class ApiDocsService extends BaseRestService {
  private async visibleServices(): Promise<Row[]> {
    const rows = (await this.ctx.db('service').where('is_active', 1).orderBy('id')) as Row[];
    const s = this.ctx.session;
    return rows.filter((r) => s.isSysAdmin || s.getServicePermissions(String(r.name)) || s.getServicePermissions(String(r.name), '*'));
  }

  protected async handleGET(): Promise<unknown> {
    const services = await this.visibleServices();
    if (!this.resourcePath) {
      if (this.request.paramBool('as_list')) return { resource: services.map((s) => s.name) };
      return combinedDoc(services, this.ctx);
    }
    const name = this.resourceParts[0].toLowerCase();
    const svc = services.find((s) => String(s.name).toLowerCase() === name);
    if (!svc) throw new NotFoundException(`Could not find a service for ${name}`);
    return serviceDoc(svc, this.ctx);
  }
}

export const apiDocsServiceType: ServiceTypeDef = {
  name: 'swagger',
  label: catalogEntry('swagger')?.label ?? 'API Docs',
  description: catalogEntry('swagger')?.description ?? 'API documenting and testing service using Swagger specifications.',
  group: ServiceTypeGroups.API_DOC,
  singleton: true,
  factory: (info: ServiceInfo) => new ApiDocsService(info),
};
