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
  const doc = template(String(svc.type));
  if (!doc) return emptyDoc(svc, ctx);
  const from = camelize(String(doc['x-template-service'] ?? svc.type));
  const to = camelize(String(svc.name));
  delete doc['x-template-service'];
  doc.servers = [{ url: `${prefix(ctx)}/${svc.name}`, description: '' }];
  doc.info = { ...(doc.info ?? {}), title: svc.label, description: svc.description ?? '' };
  for (const ops of Object.values(doc.paths ?? {})) {
    for (const op of Object.values(ops)) {
      if (op && typeof op === 'object' && typeof op.operationId === 'string') op.operationId = op.operationId.replace(from, to);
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
