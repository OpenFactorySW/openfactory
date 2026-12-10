import { confirmPop, drawer, expect, monaco, pick, success, test } from './fixtures.ts';

test.describe.configure({ mode: 'serial' });

test('servicios: crear un servicio de archivos local y editarlo', async ({ page, api }) => {
  await page.goto('/admin/services/new');
  await pick(page, page.locator('.ant-select', { hasText: 'Elige un tipo' }), 'Local File');
  await page.locator('#name').fill('e2efiles');
  await page.locator('#label').fill('Archivos e2e');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  expect((await api('system/service?filter=name%3De2efiles')).resource[0].type).toBe('local_file');

  await page.goto('/admin/services');
  await page.locator('tr', { hasText: 'e2efiles' }).locator('td').first().click();
  await page.locator('#label').fill('Archivos e2e 2');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  expect((await api('system/service?filter=name%3De2efiles')).resource[0].label).toBe('Archivos e2e 2');
});

test('archivos: carpeta, subir, editar y borrar', async ({ page, api }) => {
  await page.goto('/admin/files');
  await pick(page, page.locator('.ant-select').first(), 'e2efiles');
  await page.getByRole('button', { name: /Carpeta/ }).click();
  await page.getByPlaceholder('Nombre').fill('docs');
  await page.locator('.ant-modal-confirm .ant-btn-primary').click();
  await success(page);
  await page.locator('tr', { hasText: 'docs' }).getByText('docs').click();
  await page.locator('input[type=file]').setInputFiles({ name: 'hola.txt', mimeType: 'text/plain', buffer: Buffer.from('hola mundo') });
  await expect.poll(() => api('e2efiles/docs/hola.txt')).toBe('hola mundo');

  await page.locator('tr', { hasText: 'hola.txt' }).locator('[aria-label=edit]').click();
  await monaco(page, page.locator('.ant-modal'), 'contenido editado');
  await page.locator('.ant-modal .ant-btn-primary').click();
  await success(page);
  expect(await api('e2efiles/docs/hola.txt')).toBe('contenido editado');

  await page.locator('tr', { hasText: 'hola.txt' }).locator('[aria-label=delete]').click();
  await confirmPop(page);
  await expect.poll(async () => ((await api('e2efiles/docs/')).resource ?? []).map((f: any) => f.name)).not.toContain('hola.txt');
});

test('esquema: crear tabla y agregar un campo', async ({ page, api }) => {
  await page.goto('/admin/schema');
  await page.getByRole('button', { name: /Nueva tabla/ }).click();
  await monaco(page, page.locator('.ant-modal'), JSON.stringify({ name: 'e2e_items', field: [{ name: 'id', type: 'id' }, { name: 'title', type: 'string', size: 80 }, { name: 'done', type: 'boolean', default: false }] }));
  await page.locator('.ant-modal .ant-btn-primary').click();
  await success(page);
  expect((await api('db/_schema/e2e_items')).name).toBe('e2e_items');

  await page.getByText('e2e_items', { exact: true }).first().click();
  await page.getByRole('button', { name: /Agregar campo/ }).click();
  const d = drawer(page);
  await d.locator('#name').fill('qty');
  await pick(page, d.locator('.ant-select').first(), 'integer');
  await d.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  const t = await api('db/_schema/e2e_items');
  expect(t.field.find((f: any) => f.name === 'qty')?.type).toBe('integer');
});

test('datos: crear, editar y borrar un registro', async ({ page, api }) => {
  await page.goto('/admin/data');
  await pick(page, page.locator('.ant-select', { hasText: 'Tabla' }), 'e2e_items');
  await page.getByRole('button', { name: /Nuevo registro/ }).click();
  const d = drawer(page);
  await d.locator('#title').fill('primero');
  await d.locator('#qty').fill('3');
  await d.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  let rows = (await api('db/_table/e2e_items')).resource;
  expect(rows).toMatchObject([{ title: 'primero', qty: 3 }]);

  await page.locator('tr', { hasText: 'primero' }).locator('[aria-label=edit]').click();
  await d.locator('#title').fill('editado');
  await d.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  rows = (await api('db/_table/e2e_items')).resource;
  expect(rows[0].title).toBe('editado');

  await page.locator('tr', { hasText: 'editado' }).locator('[aria-label=delete]').click();
  await confirmPop(page);
  await expect.poll(async () => (await api('db/_table/e2e_items')).resource.length).toBe(0);
});
