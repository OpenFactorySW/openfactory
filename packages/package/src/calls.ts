import {
  RestException, ServiceRequest, ServiceResponse, accessCheck, toRestException, type HandlerContext, type Row,
} from '@openfactory/core';

/**
 * ServiceManager::handleRequest de df-core: una petición interna con la sesión actual. Con
 * checkPermission se aplica el control de acceso del rol, como una petición desde la API.
 */
export async function call(
  ctx: HandlerContext, method: string, service: string, resource: string,
  params: Record<string, unknown> = {}, payload?: unknown, checkPermission = true,
): Promise<ServiceResponse> {
  const p: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) p[k] = typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v);
  const req = new ServiceRequest(method, p, payload, {}, ctx.session.requestor);
  req.service = service;
  req.resource = resource;
  req.uri = `/api/v2/${service}/${resource}`;
  try {
    if (checkPermission) await accessCheck(ctx.platform, ctx.session, method.toUpperCase(), service, resource.replace(/\/+$/, '').toLowerCase() || null);
    const svc = await ctx.platform.services.getService(service, ctx);
    return await svc.handle(req, resource, ctx);
  } catch (e) {
    const r = toRestException(e);
    return new ServiceResponse(r.toJSON(), r.statusCode);
  }
}

/** ResponseFactory::createExceptionFromResponse. */
export function exceptionFromResponse(res: ServiceResponse): RestException {
  const err = (res.content as Row | undefined)?.error as Row | undefined;
  const msg = String(err?.message ?? 'Unknown error.');
  const e = new RestException(msg, res.status, (err?.code as number | undefined) ?? res.status, err?.context ?? null);
  return e;
}

/** ResourcesWrapper::unwrapResources. */
export function unwrap(content: unknown): unknown {
  if (content && typeof content === 'object' && !Array.isArray(content) && 'resource' in (content as Row)) return (content as Row).resource;
  return content;
}

/** Arr::isAssoc de Laravel. */
export function isAssoc(v: unknown): v is Row {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
