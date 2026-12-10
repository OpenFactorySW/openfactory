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
      const text = `Hola desde ${body.model}`;
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const w of text.split(' ')) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: w + ' ' } }] })}\n\n`);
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
  expect(events.filter((e) => e.type === 'delta').map((e) => e.text).join('')).toBe('Hola desde modelo-e2e ');
  expect(events.at(-1)).toMatchObject({ type: 'done', content: 'Hola desde modelo-e2e ', usage: { output_tokens: 4 } });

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
  expect(Object.keys(doc.paths)).toEqual(['/', '/chat']);
  expect(doc.paths['/chat'].post).toBeTruthy();
  await api(`system/app/${app.id}`, { method: 'DELETE' });
  await api(`system/role/${role.id}`, { method: 'DELETE' });
});
