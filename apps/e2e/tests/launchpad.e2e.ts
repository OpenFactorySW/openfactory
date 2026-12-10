import { test, expect } from '@playwright/test';
import { ADMIN, BASE } from '../env.ts';
import { makeApi } from './fixtures.ts';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  const api = await makeApi();
  const role = (await api('system/role', { method: 'POST', body: { resource: [{ name: 'e2e_lp_role', is_active: true }] } })).resource[0];
  await api('system/app', { method: 'POST', body: { resource: [
    { name: 'e2e_lp_app', description: 'App del launchpad', type: 2, url: `${BASE}/status`, is_active: true, role_id: role.id },
    { name: 'e2e_lp_hidden', type: 2, url: `${BASE}/status`, is_active: true },
  ] } });
  await api('system/user', { method: 'POST', body: { resource: [{ email: 'e2e.lp@e2e.test', name: 'LP User', password: 'Passw0rd!123', is_active: true }] } });
});

async function login(page: import('@playwright/test').Page, email: string, password: string) {
  await page.getByLabel('Correo').first().fill(email);
  await page.getByLabel('Contraseña').first().fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

test('un usuario ve solo las apps de su rol y abre una', async ({ page }) => {
  await page.goto('/launchpad');
  await login(page, 'e2e.lp@e2e.test', 'Passw0rd!123');
  await expect(page.getByText('Tus aplicaciones')).toBeVisible();
  await expect(page.locator('[data-app=e2e_lp_app]')).toBeVisible();
  await expect(page.locator('[data-app=e2e_lp_hidden]')).toHaveCount(0);
  await page.locator('[data-app=e2e_lp_app]').click();
  await expect(page.frameLocator('iframe').locator('body')).toContainText('OpenFactory');
  await page.getByRole('button', { name: /Apps/ }).click();
  await page.reload();
  await expect(page.getByText('Tus aplicaciones')).toBeVisible();
  await page.locator('[aria-label=logout]').click();
  await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible();
});

test('una contraseña incorrecta muestra el error', async ({ page }) => {
  await page.goto('/launchpad');
  await login(page, 'e2e.lp@e2e.test', 'mala');
  await expect(page.locator('.ant-alert-error')).toBeVisible();
});

test('un administrador ve todas las apps y el enlace a administración', async ({ page }) => {
  await page.goto('/launchpad');
  await login(page, ADMIN.email, ADMIN.password);
  await expect(page.getByRole('link', { name: /Administración/ })).toBeVisible();
  await expect(page.locator('[data-app=e2e_lp_hidden]')).toBeVisible();
});
