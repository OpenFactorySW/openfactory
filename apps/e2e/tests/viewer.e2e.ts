import { expect, pick, test } from './fixtures.ts';

test('archivos: abrir dreamfactory.log en una ventana aparte', async ({ page, api }) => {
  // Una línea de error para comprobar el resaltado.
  await api('db/_table/no_existe_e2e');
  await page.goto('/admin/files');
  await pick(page, page.locator('.page-head .ant-select').first(), 'logs');
  const row = page.locator('tr', { hasText: 'dreamfactory.log' });
  await expect(row).toBeVisible();
  const [popup] = await Promise.all([page.waitForEvent('popup'), row.getByRole('button', { name: 'Abrir en ventana nueva' }).click()]);
  await popup.waitForLoadState();
  expect(popup.url()).toContain('/admin/view/file?service=logs&path=dreamfactory.log');
  await expect(popup.locator('.viewer-body')).toContainText('started on port');
  await expect(popup.locator('.ant-layout-sider')).toHaveCount(0);
  await popup.getByPlaceholder('Filtrar líneas').fill('started on port');
  await expect(popup.locator('.viewer-body > div:not(:empty)')).toHaveCount(1);
  await popup.close();
});

test('tareas programadas: abrir el log de una tarea en una ventana aparte', async ({ page, api }) => {
  const svc = (await api('system/service?filter=name%3Dsystem&fields=id')).resource[0];
  const created = await api('system/scheduler', { method: 'POST', body: { resource: [{ name: 'e2e_visor', service_id: svc.id, component: 'role', is_active: false }] } });
  const id = created.resource[0].id;
  await page.goto('/admin/scheduler');
  await page.locator('tr', { hasText: 'e2e_visor' }).getByRole('button', { name: 'Editar' }).click();
  await page.getByRole('tab', { name: /Log/ }).click();
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: /Abrir en ventana nueva/ }).click()]);
  await expect(popup.locator('.viewer-body')).toContainText('Tarea: e2e_visor');
  await popup.close();
  await api(`system/scheduler/${id}`, { method: 'DELETE' });
});
