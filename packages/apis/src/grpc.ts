import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import {
  BadRequestException, BaseRestService, NotFoundException, ServiceResponse, type HandlerContext, type Row, type ServiceInfo, type ServiceTypeDef,
} from '@openfactory/core';
import { catalogEntry } from '@openfactory/system';
import { configHandler, required, settings, type ConfigSpec } from './common.ts';

/**
 * Cliente gRPC (tipo "grpc"), propio de OpenFactory: con el .proto del servicio remoto, publica cada método como
 * POST /api/v2/{servicio}/{paquete.Servicio}/{Método} con JSON de entrada y salida. Así se llama a microservicios
 * gRPC desde apps, scripts (platform.api.post) y el resto de la API, con roles y scripts de eventos.
 * Métodos unarios y de streaming del servidor (devuelve la lista de mensajes); los de streaming del cliente,
 * con una lista de mensajes en "messages".
 */

export const GRPC_SPEC: ConfigSpec = {
  fields: ['address', 'tls', 'proto', 'metadata', 'timeout', 'max_messages'],
  booleans: ['tls'],
  integers: ['timeout', 'max_messages'],
  objects: ['metadata'],
  defaults: { timeout: 30, max_messages: 1000 },
  validate(cfg) {
    required(cfg, 'address', 'Address');
    required(cfg, 'proto', 'The .proto definition');
    loadProto(String(cfg.proto)); // falla al guardar si no compila
  },
};

interface Method { path: string; service: string; name: string; requestStream: boolean; responseStream: boolean; requestType: string; responseType: string }
interface Loaded { methods: Map<string, Method & { def: grpc.MethodDefinition<unknown, unknown> }> }

function loadProto(text: string): Loaded {
  const dir = mkdtempSync(join(tmpdir(), 'of-proto-'));
  try {
    const file = join(dir, 'service.proto');
    writeFileSync(file, text);
    let pkg: protoLoader.PackageDefinition;
    try {
      pkg = protoLoader.loadSync(file, { keepCase: true, longs: String, enums: String, defaults: true, oneofs: true, includeDirs: [dir] });
    } catch (e) {
      throw new BadRequestException(`The .proto definition does not compile: ${(e as Error).message}`);
    }
    const methods = new Map<string, Method & { def: grpc.MethodDefinition<unknown, unknown> }>();
    for (const [svcName, def] of Object.entries(pkg)) {
      if (!def || typeof def !== 'object' || 'format' in def) continue; // mensajes y enums
      for (const [mName, m] of Object.entries(def as Record<string, protoLoader.MethodDefinition<unknown, unknown>>)) {
        methods.set(`${svcName}/${mName}`.toLowerCase(), {
          path: m.path, service: svcName, name: mName, requestStream: m.requestStream, responseStream: m.responseStream,
          requestType: (m.requestType.type as { name?: string }).name ?? '', responseType: (m.responseType.type as { name?: string }).name ?? '', def: m as unknown as grpc.MethodDefinition<unknown, unknown>,
        });
      }
    }
    if (!methods.size) throw new BadRequestException('The .proto definition has no services.');
    return { methods };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Clientes por servicio; se cierran al editar o borrar el servicio. */
const clients = new Map<string, { sig: string; client: grpc.Client; loaded: Loaded }>();
export function purgeGrpcClients(name?: string): void {
  for (const [k, v] of [...clients]) if (!name || k === name) { clients.delete(k); v.client.close(); }
}

function statusName(code: number): string {
  return (Object.entries(grpc.status).find(([, v]) => v === code)?.[0] as string | undefined) ?? String(code);
}

/** Código HTTP equivalente a un estado gRPC (como hace grpc-gateway). */
function httpStatus(code: number): number {
  const m: Record<number, number> = { 1: 499, 2: 500, 3: 400, 4: 504, 5: 404, 6: 409, 7: 403, 8: 429, 9: 400, 10: 409, 11: 400, 12: 501, 13: 500, 14: 503, 15: 500, 16: 401 };
  return m[code] ?? 500;
}

export class GrpcService extends BaseRestService {
  private async connect(): Promise<{ client: grpc.Client; loaded: Loaded; cfg: Row }> {
    const cfg = await settings(this.ctx, this.info.id, GRPC_SPEC);
    const key = this.info.name.toLowerCase();
    const sig = JSON.stringify(cfg);
    const cur = clients.get(key);
    if (cur && cur.sig === sig) return { client: cur.client, loaded: cur.loaded, cfg };
    if (cur) cur.client.close();
    const loaded = loadProto(String(cfg.proto ?? ''));
    const creds = cfg.tls ? grpc.credentials.createSsl() : grpc.credentials.createInsecure();
    const client = new grpc.Client(String(cfg.address), creds);
    clients.set(key, { sig, client, loaded });
    return { client, loaded, cfg };
  }

  async accessList(ctx: HandlerContext): Promise<string[]> {
    const list: string[] = [];
    if (ctx.session.getServicePermissions(this.info.name)) list.push('', '*');
    try {
      const cfg = await settings(ctx, this.info.id, GRPC_SPEC);
      for (const m of loadProto(String(cfg.proto ?? '')).methods.values()) {
        if (ctx.session.getServicePermissions(this.info.name, `${m.service}/${m.name}`)) list.push(`${m.service}/`, `${m.service}/${m.name}`);
      }
    } catch { /* sin .proto válido */ }
    return [...new Set(list)];
  }

  /** Eventos {servicio}.{paquete.Servicio}.{Método}.{verbo}: un script por método. */
  protected eventTargets(): { name: string; resource: string }[] {
    if (this.resourceParts.length >= 2) return [{ name: `${this.info.name}.${this.resourceParts.slice(0, 2).join('.')}`, resource: '' }];
    return super.eventTargets();
  }

  protected async handleGET(): Promise<unknown> {
    if (this.request.paramBool('as_access_list')) return { resource: await this.accessList(this.ctx) };
    const { loaded } = await this.connect();
    const filter = this.resourceParts[0]?.toLowerCase();
    const list = [...loaded.methods.values()]
      .filter((m) => !filter || m.service.toLowerCase() === filter)
      .map((m) => ({
        name: `${m.service}/${m.name}`, service: m.service, method: m.name, request_type: m.requestType, response_type: m.responseType,
        client_streaming: m.requestStream, server_streaming: m.responseStream,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { resource: this.request.paramBool('as_list') ? list.map((m) => m.name) : list };
  }

  protected async handlePOST(): Promise<unknown> {
    if (this.resourceParts.length !== 2) throw new BadRequestException('Call a method with POST {service}/{package.Service}/{Method}.');
    const { client, loaded, cfg } = await this.connect();
    const m = loaded.methods.get(this.resourceParts.join('/').toLowerCase());
    if (!m) throw new NotFoundException(`Method '${this.resourceParts.join('/')}' not found in the .proto of '${this.info.name}'.`);
    const body = (this.request.payload && typeof this.request.payload === 'object' ? this.request.payload : {}) as Row;
    const md = new grpc.Metadata();
    for (const [k, v] of Object.entries((cfg.metadata as Row | null) ?? {})) md.set(k.toLowerCase(), String(v));
    const t = Number(this.request.param('timeout') ?? cfg.timeout) || 30;
    const options: grpc.CallOptions = { deadline: Date.now() + t * 1000 };
    const max = Number(cfg.max_messages) || 1000;
    const { requestSerialize, responseDeserialize } = m.def;
    const fail = (e: grpc.ServiceError) => new ServiceResponse({
      error: { code: e.code, message: e.details || e.message, status: statusName(e.code), status_code: httpStatus(e.code) },
    }, httpStatus(e.code));

    if (!m.requestStream && !m.responseStream) {
      return new Promise((resolve) => {
        client.makeUnaryRequest(m.path, requestSerialize, responseDeserialize, body, md, options, (err, res) => resolve(err ? fail(err) : (res as Row) ?? {}));
      });
    }
    if (!m.requestStream && m.responseStream) {
      return new Promise((resolve) => {
        const out: unknown[] = [];
        const s = client.makeServerStreamRequest(m.path, requestSerialize, responseDeserialize, body, md, options);
        s.on('data', (d) => { out.push(d); if (out.length >= max) s.cancel(); });
        s.on('error', (e: grpc.ServiceError) => resolve(e.code === grpc.status.CANCELLED && out.length >= max ? { resource: out, truncated: true } : fail(e)));
        s.on('end', () => resolve({ resource: out }));
      });
    }
    const msgs = Array.isArray(body.messages) ? body.messages : [body];
    if (m.requestStream && !m.responseStream) {
      return new Promise((resolve) => {
        const s = client.makeClientStreamRequest(m.path, requestSerialize, responseDeserialize, md, options, (err, res) => resolve(err ? fail(err) : (res as Row) ?? {}));
        for (const x of msgs) s.write(x);
        s.end();
      });
    }
    return new Promise((resolve) => {
      const out: unknown[] = [];
      const s = client.makeBidiStreamRequest(m.path, requestSerialize, responseDeserialize, md, options);
      s.on('data', (d) => { out.push(d); if (out.length >= max) s.cancel(); });
      s.on('error', (e: grpc.ServiceError) => resolve(e.code === grpc.status.CANCELLED && out.length >= max ? { resource: out, truncated: true } : fail(e)));
      s.on('end', () => resolve({ resource: out }));
      for (const x of msgs) s.write(x);
      s.end();
    });
  }
}

export function grpcServiceType(): ServiceTypeDef {
  const e = catalogEntry('grpc');
  return {
    name: 'grpc', label: e?.label ?? 'gRPC', description: e?.description ?? '', group: e?.group ?? 'API', singleton: false,
    dependenciesRequired: null, subscriptionRequired: null, serviceDefinitionEditable: false,
    config: configHandler('grpc', GRPC_SPEC),
    factory: (info: ServiceInfo) => new GrpcService(info),
  };
}
