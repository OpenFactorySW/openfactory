import { test as base, expect } from '@playwright/test';
import { ADMIN } from '../env.ts';
import { test } from './fixtures.ts';

base('login, perfil y cerrar sesión', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/admin\/$/);
  await page.getByLabel('Correo').fill(ADMIN.email);
  await page.getByLabel('Contraseña').fill('mala');
  await page.getByRole('button', { name: /entrar/i }).click();
  await expect(page.locator('.ant-alert-error, .ant-message-error').first()).toBeVisible();
  await page.getByLabel('Contraseña').fill(ADMIN.password);
  await page.getByRole('button', { name: /entrar/i }).click();
  await expect(page.locator('.ant-layout-sider')).toBeVisible();
  await page.getByText('Admin').last().click();
  await page.getByText('Cerrar sesión').click();
  await expect(page.getByLabel('Contraseña')).toBeVisible();
});

const SCREENS: [string, RegExp][] = [
  ['home', /Bienvenido/], ['apps', /Apps/], ['admins', /Administradores/], ['users', /Usuarios/], ['roles', /Roles/],
  ['services', /Servicios/], ['schema', /Esquema/], ['data', /Datos/], ['files', /Archivos/], ['scripts', /Scripts/],
  ['api-docs', /API Docs/], ['packages', /Paquetes/], ['config', /Configuración/], ['profile', /perfil/i],
];
for (const [route, title] of SCREENS) {
  test(`la pantalla ${route} carga sin errores`, async ({ page, jsErrors }) => {
    const failed: string[] = [];
    page.on('response', (r) => { if (r.url().includes('/api/v2/') && r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
    await page.goto(`/admin/${route}`);
    await expect(page.locator('main, .ant-layout-content').getByText(title).first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(failed).toEqual([]);
    expect(jsErrors).toEqual([]);
  });
}
