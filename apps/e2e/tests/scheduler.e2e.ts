import { confirmPop, drawer, expect, pick, success, test } from './fixtures.ts';

test.describe.configure({ mode: 'serial' });

test('tareas programadas: crear, ver que corre, revisar historial y log, borrar', async ({ page, api }) => {
  test.setTimeout(150_000);
  await page.goto('/admin/scheduler');
  await page.getByRole('button', { name: /Nueva tarea/ }).click();
  const d = drawer(page);
  await d.locator('#name').fill('e2e_tarea');
  await pick(page, d.locator('#service_id').locator('xpath=ancestor::div[contains(@class,"ant-select")][1]'), 'system');
  await d.locator('#component').fill('role');
  await d.locator('#frequency').fill('1');
  await d.locator('#payload').fill('no es json');
  await d.getByRole('button', { name: 'Guardar' }).click();
  await expect(d.getByText('El payload no es JSON válido')).toBeVisible();
  await d.locator('#payload').fill('');
  await d.getByRole('button', { name: 'Guardar' }).click();
  await success(page);

  const row = page.locator('tr', { hasText: 'e2e_tarea' });
  await expect(row).toContainText('GET system/role');
  await expect(row).toContainText('cada minuto');
  await expect(row).toContainText('Nunca');
  const task = (await api('system/scheduler?filter=name%3De2e_tarea')).resource[0];
  expect(task).toMatchObject({ verb: 'GET', verb_mask: 1, frequency: 1, is_active: true });

  // El reloj corre al inicio de cada minuto.
  await expect.poll(async () => (await api(`system/scheduler/${task.id}`)).run_status.last_run?.status_code, { timeout: 75_000, intervals: [2000] }).toBe(200);
  await page.reload();
  await expect(row).toContainText('200');

  await row.getByRole('button', { name: 'Editar' }).click();
  await d.getByRole('tab', { name: /Historial \(1\)/ }).click();
  await expect(d.locator('.ant-table-row')).toHaveCount(1);
  await d.getByRole('tab', { name: /Log/ }).click();
  await expect(d.getByText(/Sin errores/)).toBeVisible();
  await d.getByRole('tab', { name: 'Tarea' }).click();
  await d.getByLabel('Activa').click();
  await d.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  expect((await api(`system/scheduler/${task.id}`)).is_active).toBe(false);

  await row.getByRole('button', { name: 'Eliminar' }).click();
  await confirmPop(page);
  await expect.poll(async () => ((await api('system/scheduler?filter=name%3De2e_tarea')).resource ?? []).length).toBe(0);
});

test('tareas programadas: lunes y martes a una hora, con zona horaria', async ({ page, api }) => {
  await page.goto('/admin/scheduler');
  await page.getByRole('button', { name: /Nueva tarea/ }).click();
  const d = drawer(page);
  await d.locator('#name').fill('e2e_semanal');
  await pick(page, d.locator('#service_id').locator('xpath=ancestor::div[contains(@class,"ant-select")][1]'), 'system');
  await d.locator('#component').fill('role');
  await d.getByText('Días y hora').click();
  await d.getByLabel('Lun').check();
  await d.getByLabel('Mar').check();
  await d.locator('#__time').fill('07:30');
  await pick(page, d.locator('#timezone').locator('xpath=ancestor::div[contains(@class,"ant-select")][1]'), 'America/Lima');
  await d.getByRole('button', { name: 'Guardar' }).click();
  await success(page);

  const task = (await api('system/scheduler?filter=name%3De2e_semanal')).resource[0];
  expect(task).toMatchObject({ cron: '30 7 * * 1,2', timezone: 'America/Lima' });
  const row = page.locator('tr', { hasText: 'e2e_semanal' });
  await expect(row).toContainText('lun, mar 07:30 (America/Lima)');

  // Al editar vuelve en modo días y hora; se cambia a cada N minutos.
  await row.getByRole('button', { name: 'Editar' }).click();
  await expect(d.getByLabel('Lun')).toBeChecked();
  await expect(d.locator('#__time')).toHaveValue('07:30');
  await d.getByText('Cada N minutos').click();
  await d.locator('#frequency').fill('15');
  await d.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  expect((await api(`system/scheduler/${task.id}`))).toMatchObject({ cron: null, timezone: null, frequency: 15 });
  await expect(row).toContainText('cada 15 min');

  await row.getByRole('button', { name: 'Eliminar' }).click();
  await confirmPop(page);
  await expect.poll(async () => ((await api('system/scheduler?filter=name%3De2e_semanal')).resource ?? []).length).toBe(0);
});
