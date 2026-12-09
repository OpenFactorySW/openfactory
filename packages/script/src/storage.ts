import { NotImplementedException, RequestorTypes, ServiceRequest, type HandlerContext, type Row } from '@openfactory/core';

/**
 * Contenido de un script guardado en un servicio de archivos (storage_service_id + storage_path),
 * como ScriptableEventHandler::getEventScript y Script::getConfig: GET con include_properties y
 * content, y luego base64_decode. Los repositorios SCM (GitHub, GitLab) aún no están soportados.
 */
export async function loadStoredScript(ctx: HandlerContext, serviceId: unknown, storagePath: unknown, scmRepo?: unknown, scmRef?: unknown): Promise<string | null> {
  if (!serviceId || !storagePath) return null;
  const row = (await ctx.platform.db('service').where('id', Number(serviceId)).first()) as Row | undefined;
  if (!row) throw new NotImplementedException(`Service with id '${serviceId}' not found.`);
  const name = String(row.name);
  const path = String(storagePath).replace(/^\/+|\/+$/g, '');
  const svc = await ctx.platform.services.getService(name, ctx);
  if (['github', 'gitlab', 'bitbucket'].includes(svc.info.type)) {
    void scmRepo; void scmRef;
    throw new NotImplementedException('Scripts stored in source control repositories are not supported yet.');
  }
  const req = new ServiceRequest('GET', { include_properties: '1', content: '1' }, undefined, {}, RequestorTypes.API);
  req.service = name;
  req.resource = path;
  const res = await svc.handle(req, path, ctx);
  if (res.status >= 300) {
    const c = res.content as Row | undefined;
    throw new Error(String((c?.error as Row | undefined)?.message ?? `Failed to fetch remote script '${path}'.`));
  }
  const content = (res.content as Row | undefined)?.content;
  return Buffer.from(String(content ?? ''), 'base64').toString('utf8');
}
