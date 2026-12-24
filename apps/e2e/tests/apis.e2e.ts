import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BASE } from '../env.ts';
import { expect, test } from './fixtures.ts';

test.describe.configure({ mode: 'serial' });

const PROTO = `syntax = "proto3";
package demo;
service Greeter {
  rpc SayHello (HelloRequest) returns (HelloReply);
  rpc Count (CountRequest) returns (stream HelloReply);
}
message HelloRequest { string name = 1; }
message CountRequest { int32 n = 1; }
message HelloReply { string message = 1; }
`;

let server: grpc.Server;
let port = 0;
test.beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-e2e-grpc-'));
  writeFileSync(join(dir, 'demo.proto'), PROTO);
  const pkg = grpc.loadPackageDefinition(protoLoader.loadSync(join(dir, 'demo.proto'))) as any;
  server = new grpc.Server();
  server.addService(pkg.demo.Greeter.service, {
    SayHello: (call: any, cb: any) => cb(null, { message: `Hola ${call.request.name} (${call.metadata.get('x-tenant')[0] ?? '-'})` }),
    Count: (call: any) => { for (let i = 1; i <= call.request.n; i++) call.write({ message: `n${i}` }); call.end(); },
  });
  port = await new Promise<number>((r, j) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? j(e) : r(p))));
});
test.afterAll(() => { server?.forceShutdown(); });

test('GraphQL: tablas, relaciones, mutaciones y la pantalla del servicio', async ({ page, api }) => {
  await api('db/_schema', { method: 'POST', body: { resource: [
    { name: 'gq_cliente', field: [{ name: 'id', type: 'id' }, { name: 'nombre', type: 'string' }] },
    { name: 'gq_pedido', field: [{ name: 'id', type: 'id' }, { name: 'total', type: 'decimal' }, { name: 'cliente_id', type: 'reference', ref_table: 'gq_cliente', ref_field: 'id' }] },
  ] } });
  await api('db/_table/gq_cliente', { method: 'POST', body: { resource: [{ nombre: 'Ana' }, { nombre: 'Beto' }] } });
  await api('db/_table/gq_pedido', { method: 'POST', body: { resource: [{ total: 10, cliente_id: 1 }, { total: 20, cliente_id: 1 }, { total: 5, cliente_id: 2 }] } });
  await api('system/service', { method: 'POST', body: { resource: [{ name: 'e2egql', type: 'graphql', is_active: true, config: { mode: 'database', services: ['db'] } }] } });

  const q = await api('e2egql', { method: 'POST', body: { query: '{ gq_cliente(order: "id") { nombre gq_pedido_by_cliente_id { total gq_cliente_by_cliente_id { nombre } } } gq_pedido_count(filter: "total > 6") }' } });
  expect(q.data.gq_cliente[0]).toEqual({ nombre: 'Ana', gq_pedido_by_cliente_id: [{ total: 10, gq_cliente_by_cliente_id: { nombre: 'Ana' } }, { total: 20, gq_cliente_by_cliente_id: { nombre: 'Ana' } }] });
  expect(q.data.gq_pedido_count).toBe(2);
  const m = await api('e2egql', { method: 'POST', body: { query: 'mutation($r: [JSON!]!) { insert_gq_cliente(records: $r) { id nombre } }', variables: { r: [{ nombre: 'Carla' }] } } });
  expect(m.data.insert_gq_cliente[0].nombre).toBe('Carla');
  expect((await api('e2egql', { method: 'POST', body: { query: '{ nada }' } })).errors[0].message).toContain('nada');

  const svc = (await api('system/service?filter=name%3De2egql')).resource[0];
  await page.goto(`/admin/services/${svc.id}`);
  await page.getByRole('button', { name: 'Ver esquema' }).click();
  await expect(page.locator('pre')).toContainText('type GqCliente');
});

test('gRPC: métodos del .proto como REST, unario y streaming', async ({ page, api }) => {
  await api('system/service', { method: 'POST', body: { resource: [{ name: 'e2egrpc', type: 'grpc', is_active: true, config: { address: `127.0.0.1:${port}`, proto: PROTO, metadata: { 'x-tenant': 'acme' } } }] } });
  expect(await api('e2egrpc/demo.Greeter/SayHello', { method: 'POST', body: { name: 'Luis' } })).toEqual({ message: 'Hola Luis (acme)' });
  expect(await api('e2egrpc/demo.Greeter/Count', { method: 'POST', body: { n: 2 } })).toEqual({ resource: [{ message: 'n1' }, { message: 'n2' }] });
  const bad = await api('system/service', { method: 'POST', body: { resource: [{ name: 'e2egrpc2', type: 'grpc', config: { address: 'x:1', proto: 'syntax = "proto3"; message {' } }] } });
  expect(JSON.stringify(bad)).toContain('does not compile');
  const svc = (await api('system/service?filter=name%3De2egrpc')).resource[0];
  await page.goto(`/admin/services/${svc.id}`);
  await expect(page.locator('.ant-card', { hasText: 'Métodos' })).toContainText('demo.Greeter/SayHello');
});

test('MCP: handshake, herramientas según el rol y llamadas', async ({ api }) => {
  await api('system/service', { method: 'POST', body: { resource: [{ name: 'e2emcp', type: 'mcp', is_active: true, config: { services: ['db'], read_only: true } }] } });
  const mcp = (await api('system/service?filter=name%3De2emcp')).resource[0];
  const db = (await api('system/service?filter=name%3Ddb')).resource[0];
  // Una app con acceso al MCP y solo de lectura a la tabla gq_pedido.
  const role = (await api('system/role', { method: 'POST', body: { resource: [{ name: 'e2e_mcp_role', is_active: true, role_service_access_by_role_id: [
    { service_id: mcp.id, component: '*', verb_mask: 2, requestor_mask: 1 },
    { service_id: db.id, component: '_table/gq_pedido', verb_mask: 1, requestor_mask: 1 },
    { service_id: db.id, component: '_schema/*', verb_mask: 1, requestor_mask: 1 },
  ] }] } })).resource[0];
  const app = (await api('system/app?fields=id,api_key', { method: 'POST', body: { resource: [{ name: 'e2e_mcp_app', is_active: true, type: 0, role_id: role.id }] } })).resource[0];
  const rpc = async (method: string, params: unknown = {}) => {
    const r = await fetch(`${BASE}/api/v2/e2emcp`, { method: 'POST', headers: { 'X-DreamFactory-API-Key': app.api_key, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    return r.json();
  };
  const init = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
  expect(init.result).toMatchObject({ protocolVersion: '2025-11-25', capabilities: { tools: {} } });
  const tools = (await rpc('tools/list')).result.tools.map((t: any) => t.name);
  expect(tools).toEqual(['db_describe_table', 'db_list_tables', 'db_query']);
  const ok = await rpc('tools/call', { name: 'db_query', arguments: { table: 'gq_pedido', filter: 'total > 6' } });
  expect(ok.result.isError).toBe(false);
  expect(ok.result.structuredContent.resource).toHaveLength(2);
  const denied = await rpc('tools/call', { name: 'db_query', arguments: { table: 'gq_cliente' } });
  expect(denied.result.isError).toBe(true);
  expect((await rpc('server/discover', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } })).result.supportedVersions).toContain('2026-07-28');
});
