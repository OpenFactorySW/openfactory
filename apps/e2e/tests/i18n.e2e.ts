import { expect, test } from './fixtures.ts';

test('idioma: se cambia en Configuración y vale para la administración y el Launchpad', async ({ page, api }) => {
  try {
    await page.goto('/admin/config');
    await page.getByRole('tab', { name: 'Idioma', exact: true }).click();
    await page.getByRole('combobox').last().click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: 'English' }).click();
    await page.getByRole('button', { name: 'Guardar' }).click();
    // Se recarga la página con el nuevo idioma.
    await expect(page.getByRole('tab', { name: 'Language', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    expect(await (await fetch(new URL('/openfactory/settings', page.url())).then((r) => r.json())).locale).toBe('en');
    await page.goto('/admin/services');
    await expect(page.getByRole('button', { name: 'New service' })).toBeVisible();
    // El Launchpad usa el mismo idioma, aun sin sesión.
    await page.goto('/launchpad');
    await expect(page.getByText('Sign in to see your applications.')).toBeVisible();
  } finally {
    await api('system/custom/admin_locale', { method: 'PATCH', body: { value: 'es' } });
  }
  await page.goto('/admin/config');
  await expect(page.getByRole('heading', { name: 'Configuración' })).toBeVisible();
});
