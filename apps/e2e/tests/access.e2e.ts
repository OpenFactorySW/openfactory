import { confirmPop, drawer, expect, pick, success, test } from './fixtures.ts';

test.describe.configure({ mode: 'serial' });

test('roles: crear con acceso a un servicio y quitarlo', async ({ page, api }) => {
  await page.goto('/admin/roles');
  await page.getByRole('button', { name: /Nuevo/ }).click();
  const d = drawer(page);
  await d.locator('#name').fill('e2e_role');
  await d.getByLabel('Descripción').fill('desde e2e');
  await d.getByRole('button', { name: /Agregar acceso/ }).click();
  await pick(page, d.locator('.ant-card').first().locator('.ant-select').first(), 'db');
  await d.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  let role = (await api('system/role?filter=name%3De2e_role&related=role_service_access_by_role_id')).resource[0];
  expect(role.role_service_access_by_role_id).toHaveLength(1);

  await page.locator('tr', { hasText: 'e2e_role' }).getByRole('button').first().click();
  await d.getByRole('button', { name: /Quitar/ }).first().click();
  await d.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  role = (await api('system/role?filter=name%3De2e_role&related=role_service_access_by_role_id')).resource[0];
  expect(role.role_service_access_by_role_id).toHaveLength(0);
});

test('apps: crear, regenerar la API key, descargar .dfpkg y borrar', async ({ page, api }) => {
  await page.goto('/admin/apps');
  await page.getByRole('button', { name: /Nueva app/ }).click();
  const d = drawer(page);
  await d.locator('#name').fill('e2e_app');
  await d.getByLabel('Descripción').fill('app e2e');
  await d.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  const app = (await api('system/app?filter=name%3De2e_app')).resource[0];
  const row = page.locator('tr', { hasText: 'e2e_app' });
  await expect(row).toContainText(app.api_key.slice(0, 12));

  await row.locator('[aria-label=sync]').click();
  await expect.poll(async () => (await api('system/app?filter=name%3De2e_app')).resource[0].api_key).not.toBe(app.api_key);

  const [dl] = await Promise.all([page.waitForEvent('download'), row.locator('[aria-label=download], [aria-label=cloud-download]').first().click()]);
  expect(dl.suggestedFilename()).toBe('e2e_app.dfpkg');

  await row.locator('[aria-label=delete]').click();
  await confirmPop(page);
  await expect.poll(async () => ((await api('system/app?filter=name%3De2e_app')).resource ?? []).length).toBe(0);
});

test('usuarios: crear con una clave y quitarla', async ({ page, api }) => {
  await page.goto('/admin/users');
  await page.getByRole('button', { name: /Nuev/ }).click();
  const d = drawer(page);
  await d.getByLabel('Correo', { exact: true }).fill('e2e.user@e2e.test');
  await d.getByLabel('Nombre para mostrar').fill('E2E User');
  await d.locator('#first_name').fill('E2E');
  await d.locator('#password').fill('Passw0rd!123');
  await d.getByRole('button', { name: /Agregar clave/ }).last().click();
  await d.locator('input[id*=lookup_by_user_id][id$=_name]').first().fill('color');
  await d.locator('input[id*=lookup_by_user_id][id$=_value]').first().fill('verde');
  await d.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  const q = 'system/user?filter=email%3De2e.user%40e2e.test&related=lookup_by_user_id';
  let u = (await api(q)).resource[0];
  expect(u.is_active).toBe(true);
  expect(u.lookup_by_user_id.map((l: any) => l.value)).toEqual(['verde']);

  await page.locator('tr', { hasText: 'e2e.user@e2e.test' }).getByRole('button').first().click();
  await d.locator('[aria-label=minus-circle], [aria-label=delete]').first().click();
  await d.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  u = (await api(q)).resource[0];
  expect(u.lookup_by_user_id).toHaveLength(0);
});

test('administradores: crear', async ({ page, api }) => {
  await page.goto('/admin/admins');
  await page.getByRole('button', { name: /Nuev/ }).click();
  const d = drawer(page);
  await d.getByLabel('Correo', { exact: true }).fill('e2e.admin@e2e.test');
  await d.getByLabel('Nombre para mostrar').fill('E2E Admin');
  await d.locator('#password').fill('Passw0rd!123');
  await d.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  expect((await api('system/admin?filter=email%3De2e.admin%40e2e.test')).resource).toHaveLength(1);
});
