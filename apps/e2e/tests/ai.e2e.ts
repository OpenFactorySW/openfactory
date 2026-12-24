import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { ADMIN, BASE } from '../env.ts';
import { expect, pick, success, test } from './fixtures.ts';

test.describe.configure({ mode: 'serial' });

/** API compatible con OpenAI de mentira: responde /chat/completions en JSON o en SSE y guarda la última petición. */
let mock: http.Server;
let mockUrl = '';
let last: { auth?: string; body: any } = { body: null };
test.beforeAll(async () => {
  mock = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      last = { auth: req.headers.authorization, body };
      if (body.model === 'mala') { res.writeHead(401, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'invalid key' } })); return; }
      const sys = String(body.messages?.[0]?.content ?? '');
      const text = sys.includes('OpenFactory')
        ? (sys.includes('Do not rewrite the script') ? 'Este script marca la respuesta.' : 'Listo:\n```js\nevent.response.content.desde_ia = true;\n```\nMarca la respuesta.')
        : `Hola desde ${body.model}`;
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const w of text.match(/[^ ]+ ?/g) ?? []) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 4 } })}\n\n`);
        res.end('data: [DONE]\n\n');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ model: body.model, choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 4 } }));
    });
  });
  await new Promise<void>((r) => mock.listen(0, '127.0.0.1', () => r()));
  mockUrl = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;
});
test.afterAll(() => { mock.close(); });

test('IA: crear el servicio desde Servicios, la API key queda cifrada y oculta', async ({ page, api }) => {
  await page.goto('/admin/services/new');
  await pick(page, page.locator('.ant-select', { hasText: 'Elige un tipo' }), 'AI Service');
  await page.locator('#name').fill('e2eia');
  await page.locator('#label').fill('IA e2e');
  await page.getByRole('tab', { name: 'Configuración' }).click();
  await pick(page, page.locator('.ant-form-item', { hasText: 'Provider' }).locator('.ant-select'), 'OpenAI-compatible');
  await page.locator('.ant-form-item', { hasText: 'API Key' }).locator('input').fill('sk-e2e-secreta');
  await page.locator('.ant-form-item', { hasText: /^Model/ }).locator('input').first().fill('modelo-e2e');
  await page.locator('.ant-form-item', { hasText: 'Base URL' }).locator('input').fill(mockUrl);
  await page.locator('.ant-form-item', { hasText: 'System Prompt' }).locator('input, textarea').first().fill('Eres breve');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await success(page);

  const svc = (await api('system/service?filter=name%3De2eia')).resource[0];
  expect(svc.type).toBe('ai');
  expect(svc.config).toMatchObject({ provider: 'openai_compatible', model: 'modelo-e2e', api_key: '**********', base_url: mockUrl });

  // Guardar con la clave oculta conserva la clave real.
  await api(`system/service/${svc.id}`, { method: 'PATCH', body: { config: { ...svc.config, max_tokens: 300 } } });
  await api('e2eia/chat', { method: 'POST', body: { prompt: 'hola' } });
  expect(last.auth).toBe('Bearer sk-e2e-secreta');
  expect(last.body).toMatchObject({ model: 'modelo-e2e', max_tokens: 300, messages: [{ role: 'system', content: 'Eres breve' }, { role: 'user', content: 'hola' }] });
});

test('IA: /chat en JSON, en streaming y errores', async ({ api }) => {
  expect(await api('e2eia/chat')).toMatchObject({ provider: 'openai_compatible', model: 'modelo-e2e', allow_model_override: false });
  expect((await api('e2eia/chat', { method: 'POST', body: { prompt: 'hola', model: 'otro' } })).error.status_code).toBe(400);
  const r = await api('e2eia/chat', { method: 'POST', body: { messages: [{ role: 'user', content: 'hola' }] } });
  expect(r).toMatchObject({ content: 'Hola desde modelo-e2e', stop_reason: 'stop', usage: { input_tokens: 3, output_tokens: 4 } });

  const token = (await (await fetch(`${BASE}/api/v2/system/admin/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN) })).json()).session_token;
  const s = await fetch(`${BASE}/api/v2/e2eia/chat`, { method: 'POST', headers: { 'X-DreamFactory-Session-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: 'hola', stream: true }) });
  expect(s.headers.get('content-type')).toContain('text/event-stream');
  const events = (await s.text()).split('\n\n').filter(Boolean).map((l) => JSON.parse(l.replace(/^data: /, '')));
  expect(events.filter((e) => e.type === 'delta').map((e) => e.text).join('')).toBe('Hola desde modelo-e2e');
  expect(events.at(-1)).toMatchObject({ type: 'done', content: 'Hola desde modelo-e2e', usage: { output_tokens: 4 } });

  expect((await api('e2eia/chat', { method: 'POST', body: {} })).error.status_code).toBe(400);
  const svc = (await api('system/service?filter=name%3De2eia')).resource[0];
  await api(`system/service/${svc.id}`, { method: 'PATCH', body: { config: { ...svc.config, model: 'mala' } } });
  expect((await api('e2eia/chat', { method: 'POST', body: { prompt: 'hola' } })).error).toMatchObject({ status_code: 502, code: 401 });
  await api(`system/service/${svc.id}`, { method: 'PATCH', body: { config: { ...svc.config, model: 'modelo-e2e' } } });

  // Validación al guardar.
  const bad = await api('system/service', { method: 'POST', body: { resource: [{ name: 'e2eia2', type: 'ai', config: { provider: 'openai', model: 'gpt-6.2-astra' } }] } });
  expect(JSON.stringify(bad)).toContain('An API key is required');
});

test('IA: acceso por rol, scripts de eventos y API Docs', async ({ api }) => {
  const svc = (await api('system/service?filter=name%3De2eia')).resource[0];
  const role = (await api('system/role', { method: 'POST', body: { resource: [{ name: 'e2e_ia_role', is_active: true, role_service_access_by_role_id: [{ service_id: svc.id, component: 'chat', verb_mask: 2, requestor_mask: 1 }] }] } })).resource[0];
  const app = (await api('system/app?fields=id,api_key', { method: 'POST', body: { resource: [{ name: 'e2e_ia_app', is_active: true, type: 0, role_id: role.id }] } })).resource[0];
  const call = (method: string) => fetch(`${BASE}/api/v2/e2eia/chat`, { method, headers: { 'X-DreamFactory-API-Key': app.api_key, 'Content-Type': 'application/json' }, body: method === 'POST' ? JSON.stringify({ prompt: 'hola' }) : undefined });
  expect((await call('POST')).status).toBe(200);
  expect((await call('GET')).status).toBe(401);

  const events = (await api('system/event?as_list=true')).resource as string[];
  expect(events).toEqual(expect.arrayContaining(['e2eia.chat.post']));
  await api('system/event_script/e2eia.chat.post.pre_process', { method: 'POST', body: { type: 'nodejs', is_active: true, allow_event_modification: true, content: 'event.request.payload.system = "Desde script";' } });
  await api('system/event_script/e2eia.chat.post.post_process', { method: 'POST', body: { type: 'nodejs', is_active: true, allow_event_modification: true, content: 'event.response.content.revisado = true;' } });
  expect(await api('e2eia/chat', { method: 'POST', body: { prompt: 'hola' } })).toMatchObject({ revisado: true });
  expect(last.body.messages[0]).toEqual({ role: 'system', content: 'Eres breve\n\nDesde script' });
  for (const n of ['pre_process', 'post_process']) await api(`system/event_script/e2eia.chat.post.${n}`, { method: 'DELETE' });

  const doc = await api('api_docs/e2eia');
  expect(Object.keys(doc.paths)).toEqual(['/', '/chat', '/script']);
  expect(doc.paths['/chat'].post).toBeTruthy();
  await api(`system/app/${app.id}`, { method: 'DELETE' });
  await api(`system/role/${role.id}`, { method: 'DELETE' });
});

test('IA en Scripts: /script con contexto del evento, solo para administradores', async ({ api }) => {
  const r = await api('e2eia/script', { method: 'POST', body: { action: 'generate', event: 'system.role.get.post_process', type: 'python', prompt: 'marca la respuesta', locale: 'es' } });
  expect(r).toMatchObject({ action: 'generate', code: 'event.response.content.desde_ia = true;\n', explanation: 'Listo:\n\nMarca la respuesta.' });
  expect(last.body.messages[0].content).toContain('Language: Python 3');
  expect(last.body.messages[0].content).toContain('in Spanish');
  expect(last.body.messages[1].content).toContain('Event: system.role.get.post_process');
  expect(last.body.messages[1].content).toContain('It runs AFTER the GET call');
  // Servicios y conectores creados: la IA sabe qué puede llamar con platform.api (sin system, user ni api_docs).
  expect(last.body.messages[1].content).toContain('Services and connectors created in this instance');
  expect(last.body.messages[1].content).toContain('- "email" (Local Email Service, Email)');
  expect(last.body.messages[1].content).toMatch(/POST \/ - Send an email.*Body: \{template, template_id, to,/);
  expect(last.body.messages[1].content).toContain('"db/_table/{table}"');
  expect(last.body.messages[1].content).not.toContain('- "system"');
  expect(await api('e2eia/script', { method: 'POST', body: { action: 'explain', code: 'x = 1' } })).toMatchObject({ action: 'explain', code: null, explanation: 'Este script marca la respuesta.' });
  expect((await api('e2eia/script', { method: 'POST', body: { action: 'generate' } })).error.status_code).toBe(400);

  // Con una app y un rol que sí puede usar /chat, /script sigue cerrado: es solo para administradores.
  const svc = (await api('system/service?filter=name%3De2eia')).resource[0];
  const role = (await api('system/role', { method: 'POST', body: { resource: [{ name: 'e2e_ia_role2', is_active: true, role_service_access_by_role_id: [{ service_id: svc.id, component: '*', verb_mask: 31, requestor_mask: 1 }] }] } })).resource[0];
  const app = (await api('system/app?fields=id,api_key', { method: 'POST', body: { resource: [{ name: 'e2e_ia_app2', is_active: true, type: 0, role_id: role.id }] } })).resource[0];
  const res = await fetch(`${BASE}/api/v2/e2eia/script`, { method: 'POST', headers: { 'X-DreamFactory-API-Key': app.api_key, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'generate', prompt: 'x' }) });
  expect(res.status).toBe(403);
  await api(`system/app/${app.id}`, { method: 'DELETE' });
  await api(`system/role/${role.id}`, { method: 'DELETE' });
});

test('IA en Scripts: generar desde el editor, ver el diff, aceptar y guardar', async ({ page, api }) => {
  const name = 'system.role.get.pre_process';
  await api(`system/event_script/${name}`, { method: 'POST', body: { type: 'nodejs', is_active: false, content: '// antes\n' } });
  await page.goto('/admin/scripts');
  await page.locator('.created-scripts .ant-table-row', { hasText: 'role.get' }).filter({ hasText: 'antes' }).first().click();
  const panel = page.locator('.script-assistant');
  await expect(panel.getByRole('combobox')).toBeVisible();
  await pick(page, panel.locator('.ant-select'), 'e2eia');
  await panel.getByLabel('Instrucciones para la IA').fill('marca la respuesta');
  await panel.getByRole('button', { name: /Generar o modificar/ }).click();
  await expect(panel.locator('.script-diff')).toBeVisible();
  await expect(panel).toContainText('Marca la respuesta.');
  await panel.getByRole('button', { name: /Aceptar cambios/ }).click();
  await page.locator('.ant-card-extra').getByRole('button', { name: /Guardar/ }).click();
  await success(page);
  expect((await api(`system/event_script/${name}`)).content).toBe('event.response.content.desde_ia = true;\n');

  await panel.getByRole('button', { name: /Explicar/ }).click();
  await expect(panel.locator('.ai-answer')).toContainText('Este script marca la respuesta.');
  await api(`system/event_script/${name}`, { method: 'DELETE' });
});

test('IA en Scripts: crear un servicio de IA desde el editor', async ({ page, api }) => {
  await api('system/event_script/system.role.get.queued', { method: 'POST', body: { type: 'nodejs', is_active: false, content: '// cola\n' } });
  await page.goto('/admin/scripts');
  await page.locator('.created-scripts .ant-table-row', { hasText: 'role.get' }).filter({ hasText: 'en cola' }).first().click();
  await page.locator('.script-assistant').getByRole('button', { name: 'Nuevo servicio de IA' }).click();
  const modal = page.locator('.ant-modal');
  await modal.locator('#name').fill('e2eia_modal');
  await pick(page, modal.locator('.ant-form-item', { hasText: 'Provider' }).locator('.ant-select'), 'Ollama');
  await modal.locator('.ant-form-item', { hasText: /^Model/ }).locator('input').first().fill('llama-e2e');
  await modal.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  const svc = (await api('system/service?filter=name%3De2eia_modal')).resource[0];
  expect(svc).toMatchObject({ type: 'ai', config: { provider: 'ollama', model: 'llama-e2e' } });
  await expect(page.locator('.script-assistant .ant-select')).toContainText('e2eia_modal');
  await api(`system/service/${svc.id}`, { method: 'DELETE' });
  await api('system/event_script/system.role.get.queued', { method: 'DELETE' });
});

test('IA en Scripts: esquema de la tabla, sus relacionadas y, a pedido, todas las tablas', async ({ page, api }) => {
  await api('db/_schema', { method: 'POST', body: { resource: [
    { name: 'e2eai_pais', field: [{ name: 'id', type: 'id' }, { name: 'nombre_pais', type: 'string' }] },
    { name: 'e2eai_cliente', field: [{ name: 'id', type: 'id' }, { name: 'nombre', type: 'string', allow_null: false }, { name: 'pais_id', type: 'reference', ref_table: 'e2eai_pais', ref_field: 'id' }] },
    { name: 'e2eai_otra', field: [{ name: 'id', type: 'id' }, { name: 'columna_suelta', type: 'string' }] },
  ] } });
  const ask = (include_schema: boolean) => api('e2eia/script', { method: 'POST', body: { action: 'generate', event: 'db._table.e2eai_cliente.post.pre_process', type: 'nodejs', prompt: 'valida', include_schema } });
  await ask(false);
  let ctx = last.body.messages[1].content as string;
  expect(ctx).toContain('Table "e2eai_cliente"');
  expect(ctx).toMatch(/pais_id: reference .*references e2eai_pais\.id/);
  expect(ctx).toContain('Related tables:');
  expect(ctx).toContain('nombre_pais: string');
  expect(ctx).not.toContain('columna_suelta');
  expect(ctx).toMatch(/All tables in "db" \(names only\):.*e2eai_otra/);
  await ask(true);
  ctx = last.body.messages[1].content as string;
  expect(ctx).toContain('Other tables in "db"');
  expect(ctx).toContain('columna_suelta: string');

  // El interruptor del panel, apagado por defecto, solo aparece en eventos de tablas.
  await api('system/event_script/db._table.e2eai_cliente.post.pre_process', { method: 'POST', body: { type: 'nodejs', is_active: false, content: '// e2e\n' } });
  await page.goto('/admin/scripts');
  await page.locator('.created-scripts .ant-table-row', { hasText: 'e2eai_cliente' }).first().click();
  const sw = page.locator('.script-assistant').getByRole('switch', { name: 'Incluir todo el esquema' });
  await expect(sw).not.toBeChecked();
  await sw.click();
  await pick(page, page.locator('.script-assistant .ant-select'), 'e2eia');
  await page.locator('.script-assistant').getByLabel('Instrucciones para la IA').fill('valida');
  await page.locator('.script-assistant').getByRole('button', { name: /Generar o modificar/ }).click();
  await expect(page.locator('.script-assistant .script-diff')).toBeVisible();
  expect(last.body.messages[1].content).toContain('columna_suelta');
  await api('system/event_script/db._table.e2eai_cliente.post.pre_process', { method: 'DELETE' });
  for (const t of ['e2eai_cliente', 'e2eai_pais', 'e2eai_otra']) await api(`db/_schema/${t}`, { method: 'DELETE' });
});

test('IA en Servicios: el script de un servicio tipo script usa el mismo asistente', async ({ page, api }) => {
  // Contexto de servicio: lo que devuelve el script es la respuesta, con su definición OpenAPI; sin evento.
  await api('e2eia/script', { method: 'POST', body: { action: 'generate', type: 'nodejs', prompt: 'lista pedidos', service: { name: 'e2e_pedidos', description: 'Pedidos del cliente', doc: '{"paths":{"/pedidos":{"get":{}}}}' } } });
  expect(last.body.messages[0].content).toContain('SCRIPT SERVICE');
  expect(last.body.messages[0].content).not.toContain('Allow event modification');
  const ctx = last.body.messages[1].content as string;
  expect(ctx).toContain('Script service: "e2e_pedidos", called at /api/v2/e2e_pedidos');
  expect(ctx).toContain('Description: Pedidos del cliente');
  expect(ctx).toContain('"/pedidos"');
  expect(ctx).not.toContain('Event:');

  // Desde la pantalla Servicios: crear un servicio Node.js, generar con la IA, aceptar y guardar.
  await page.goto('/admin/services/new');
  await pick(page, page.locator('.ant-select', { hasText: 'Elige un tipo' }), '(nodejs)');
  await page.locator('#name').fill('e2e_ia_srv');
  await page.getByRole('tab', { name: 'Configuración' }).click();
  const panel = page.locator('.script-assistant');
  await pick(page, panel.locator('.ant-select'), 'e2eia');
  await panel.getByLabel('Instrucciones para la IA').fill('devuelve hola');
  await expect(panel.getByLabel('Instrucciones para la IA')).toHaveAttribute('placeholder', /qué debe hacer el servicio/);
  await panel.getByRole('button', { name: /Generar/ }).click();
  await expect(panel.locator('.script-diff')).toBeVisible();
  expect(last.body.messages[1].content).toContain('Script service: "e2e_ia_srv"');
  await panel.getByRole('button', { name: /Aceptar cambios/ }).click();
  await page.locator('.page-head').getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  const svc = (await api('system/service?filter=name%3De2e_ia_srv')).resource[0];
  expect(svc.config.content).toBe('event.response.content.desde_ia = true;\n');
  await api(`system/service/${svc.id}`, { method: 'DELETE' });
});
