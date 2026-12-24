import { createHmac } from 'node:crypto';
import { BASE } from '../env.ts';
import { expect, pick, success, test } from './fixtures.ts';

test.describe.configure({ mode: 'serial' });

test('Webhook: crear desde Servicios, URL para copiar y firma de GitHub', async ({ page, api }) => {
  await page.goto('/admin/services/new');
  await pick(page, page.locator('.ant-select', { hasText: 'Elige un tipo' }), 'Incoming Webhook');
  await page.locator('#name').fill('e2ehook');
  await page.getByRole('tab', { name: 'Configuración' }).click();
  await pick(page, page.locator('.ant-form-item', { hasText: 'Authentication' }).locator('.ant-select'), 'GitHub');
  await page.locator('.ant-form-item', { hasText: /^Secret/ }).locator('input').first().fill('s3cret-e2e');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  await expect(page.locator('.ant-alert', { hasText: 'URL del webhook' })).toContainText(`${BASE}/api/v2/e2ehook`);

  const svc = (await api('system/service?filter=name%3De2ehook')).resource[0];
  expect(svc.config).toMatchObject({ auth: 'github', secret: '**********' });
  await api('system/event_script/e2ehook.push.post.pre_process', { method: 'POST', body: { type: 'nodejs', is_active: true, allow_event_modification: true, content: 'event.setResponse({ visto: event.request.payload.ref }, 200);' } });

  const body = JSON.stringify({ ref: 'refs/heads/main' });
  const sig = 'sha256=' + createHmac('sha256', 's3cret-e2e').update(body).digest('hex');
  const call = (s: string) => fetch(`${BASE}/api/v2/e2ehook/push`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': s }, body });
  const ok = await call(sig);
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({ visto: 'refs/heads/main' });
  expect((await call('sha256=00')).status).toBe(401);
  await api('system/event_script/e2ehook.push.post.pre_process', { method: 'DELETE' });
});

test('Mensajería: estado de las suscripciones, mensaje de prueba y etiqueta en Scripts', async ({ page, api }) => {
  // Un RabbitMQ que no existe: la suscripción queda con error y se reintenta, pero el servicio se puede usar y probar.
  await api('system/service', { method: 'POST', body: { resource: [{ name: 'e2erabbit', type: 'rabbitmq', is_active: true, config: { url: 'amqp://127.0.0.1:1', subscriptions: ['pedidos'] } }] } });
  await api('system/event_script/e2erabbit.message.pedidos.post.pre_process', { method: 'POST', body: { type: 'nodejs', is_active: true, allow_event_modification: true, content: 'event.setResponse({ ok: true, id: event.request.payload.value.id }, 200);' } });
  expect(await api('e2erabbit/message/pedidos', { method: 'POST', body: { topic: 'pedidos', value: { id: 7 } } })).toEqual({ ok: true, id: 7 });

  const events = (await api('system/event?as_list=true')).resource as string[];
  expect(events).toEqual(expect.arrayContaining(['e2erabbit.publish.post', 'e2erabbit.message.post', 'e2erabbit.message.{queue}.post']));

  const svc = (await api('system/service?filter=name%3De2erabbit')).resource[0];
  await page.goto(`/admin/services/${svc.id}`);
  const card = page.locator('.ant-card', { hasText: 'Suscripciones' });
  await expect(card).toContainText('pedidos');
  await expect(card).toContainText(/Conectando|Con error/);

  await page.goto('/admin/scripts');
  const row = page.locator('.created-scripts .ant-table-row', { hasText: 'message.pedidos.post' });
  await expect(row.locator('.service-kind')).toHaveText('RabbitMQ');
  await api('system/event_script/e2erabbit.message.pedidos.post.pre_process', { method: 'DELETE' });
  await api(`system/service/${svc.id}`, { method: 'DELETE' });
});
