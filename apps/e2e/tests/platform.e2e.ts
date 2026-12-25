import { readFileSync, writeFileSync } from 'node:fs';
import { confirmPop, drawer, expect, monaco, pick, success, test } from './fixtures.ts';

test.describe.configure({ mode: 'serial' });

test('scripts: un script TypeScript modifica la respuesta y se borra', async ({ page, api }) => {
  await page.goto('/admin/scripts');
  await page.locator('.ant-tree-title', { hasText: /^system\.environment$/ }).first().click();
  await page.locator('.ant-tree-title', { hasText: 'system.environment.get.post_process' }).first().click();
  await pick(page, page.locator('.ant-form .ant-select').first(), 'TypeScript');
  await page.getByLabel(/modificar/i).check();
  await monaco(page, page, "const c = event.response.content as Record<string, unknown>;\nc.e2e = 'ok';\n");
  await page.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  expect((await api('system/event_script/system.environment.get.post_process')).type).toBe('typescript');
  expect((await api('system/environment')).e2e).toBe('ok');

  await page.getByRole('button', { name: /Borrar/ }).click();
  await confirmPop(page);
  await expect.poll(async () => (await api('system/environment')).e2e).toBeUndefined();
});

test('scripts: el editor usa los tipos del servidor, no los del navegador', async ({ page }) => {
  await page.goto('/admin/scripts');
  await page.locator('.ant-tree-title', { hasText: /^system\.environment$/ }).first().click();
  await page.locator('.ant-tree-title', { hasText: 'system.environment.get.post_process' }).first().click();
  await pick(page, page.locator('.ant-form .ant-select').first(), 'TypeScript');
  // `document` no existe en el servidor: su subrayado confirma que el editor ya revisó el código.
  await monaco(page, page, "const r = fetch(new URL('http://x').href);\nconsole.log(event.request.method, Buffer.from('a'), process.env, r);\nsetTimeout(() => {}, 1);\ndocument;\nescape('a');\n");
  await expect(page.locator('.monaco-editor .squiggly-error')).toHaveCount(1, { timeout: 30_000 });
  // El `event` del navegador está obsoleto y Monaco lo tachaba. Solo debe salir tachado `escape`, obsoleto en ECMAScript.
  await expect(page.locator('.monaco-editor .squiggly-inline-deprecated')).toHaveText(['escape']);
});

test('configuración: CORS, clave global y vaciar caché', async ({ page, api }) => {
  await page.goto('/admin/config');
  await page.getByRole('tab', { name: 'CORS' }).click();
  await page.locator('button:visible', { hasText: 'Nuevo' }).click();
  let d = drawer(page);
  await d.locator('#path').fill('api/v2/e2e*');
  await d.locator('#origin').fill('https://e2e.test');
  await d.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  expect((await api('system/cors?filter=origin%3Dhttps%3A%2F%2Fe2e.test')).resource).toHaveLength(1);

  await page.getByRole('tab', { name: /Claves/ }).click();
  await page.locator('button:visible', { hasText: 'Nuevo' }).click();
  d = drawer(page);
  await d.locator('#name').fill('e2e_key');
  await d.locator('#value').fill('v1');
  await d.getByRole('button', { name: 'Guardar' }).click();
  await success(page);
  expect((await api('system/lookup?filter=name%3De2e_key')).resource[0].value).toBe('v1');

  await page.getByRole('tab', { name: /Caché/ }).click();
  await page.getByRole('button', { name: /Vaciar todo/ }).click();
  await confirmPop(page);
  await success(page);
});

test('perfil: guardar el teléfono', async ({ page, api }) => {
  await page.goto('/admin/profile');
  await page.locator('#phone').fill('555-0101');
  await page.getByRole('button', { name: 'Guardar' }).first().click();
  await success(page);
  expect((await api('system/admin/profile')).phone).toBe('555-0101');
});

test('API Docs: lista compacta, elegir un servicio, ejecutar una llamada y volver', async ({ page }) => {
  await page.goto('/admin/api-docs');
  await expect(page.locator('.doc-tile', { hasText: 'Local SQL Database' })).toBeVisible();
  await page.getByPlaceholder('Buscar servicio').fill('sql database');
  await expect(page.locator('.doc-tile')).toHaveCount(1);
  await page.locator('.doc-tile', { hasText: 'Local SQL Database' }).click();
  await expect(page).toHaveURL(/service=db/);
  await expect(page.getByRole('heading', { name: 'Local SQL Database' })).toBeVisible();
  await expect(page.locator('.swagger-ui .opblock').first()).toBeVisible();
  // Solo los endpoints del servicio elegido.
  await expect(page.locator('.swagger-ui .opblock-summary-path').first()).toContainText('/');
  expect(await page.locator('.swagger-ui .opblock-summary-path', { hasText: '/system/' }).count()).toBe(0);
  await page.locator('.opblock-get .opblock-summary').first().click();
  await page.getByRole('button', { name: 'Try it out' }).first().click();
  await page.getByRole('button', { name: 'Execute' }).first().click();
  await expect(page.locator('.live-responses-table tbody .response-col_status').first()).toHaveText(/200/);
  await page.getByRole('button', { name: 'Volver' }).click();
  await expect(page.locator('.doc-tile').first()).toBeVisible();
  await expect(page.locator('.swagger-ui')).toHaveCount(0);
});

test('paquetes: exportar un rol, descargarlo e importarlo de nuevo', async ({ page, api }, info) => {
  await api('system/role', { method: 'POST', body: { resource: [{ name: 'e2e_pkg_role', description: 'para paquete', is_active: true }] } });
  await page.goto('/admin/packages');
  const node = (t: RegExp | string) => page.locator('.ant-tree-treenode', { has: page.locator('.ant-tree-title', { hasText: t }) }).first();
  await node(/^system$/).locator('.ant-tree-switcher').click();
  await expect(async () => {
    // El árbol anima al expandir; se reintenta hasta que aparezca el rol.
    if (!(await node('e2e_pkg_role').isVisible())) await node(/^role$/).locator('.ant-tree-switcher').click();
    await expect(node('e2e_pkg_role')).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await page.locator('.ant-tree-treenode', { hasText: 'e2e_pkg_role' }).last().locator('.ant-tree-checkbox').click();
  await page.getByRole('button', { name: /Exportar/ }).click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Descargar/ }).click()]);
  const zip = info.outputPath('paquete.zip');
  await dl.saveAs(zip);
  expect(readFileSync(zip).subarray(0, 2).toString()).toBe('PK');

  await api('system/role?filter=name%3De2e_pkg_role', { method: 'DELETE' });
  await page.locator('.ant-upload input[type=file]').last().setInputFiles(zip);
  await page.getByRole('button', { name: 'Importar' }).last().click();
  // No basta con success(): puede seguir en pantalla el aviso de la exportación.
  await expect(page.locator('.ant-message-success', { hasText: 'Paquete importado' })).toBeVisible();
  expect((await api('system/role?filter=name%3De2e_pkg_role')).resource[0]?.description).toBe('para paquete');
});

test('paquetes: importar conservando ids y sobrescribir el registro que ocupa el id', async ({ page, api }, info) => {
  const id = (await api('system/role', { method: 'POST', body: { resource: [{ name: 'e2e_kid', description: 'del paquete', is_active: true }] } })).resource[0].id;
  const exp = await api('system/package', { method: 'POST', body: { service: { system: { role: [id] } } } });
  // Descarga del paquete con la sesión del administrador.
  await page.goto('/admin/packages');
  const token = await page.evaluate(() => JSON.parse(localStorage.getItem('openfactory.session')!).session_token);
  const bin = Buffer.from(await (await fetch(exp.path, { headers: { 'X-DreamFactory-Session-Token': token } })).arrayBuffer());
  const zip = info.outputPath('ids.zip');
  writeFileSync(zip, bin);
  // Otro registro pasa a ocupar ese id.
  await api(`system/role/${id}`, { method: 'PATCH', body: { name: 'e2e_kid_otro', description: 'del destino' } });

  await page.locator('.ant-upload input[type=file]').last().setInputFiles(zip);
  await page.getByRole('checkbox', { name: /Conservar los ids/ }).check();
  await page.getByRole('button', { name: 'Importar' }).last().click();
  const dialog = page.locator('.ant-modal-confirm');
  await expect(dialog).toContainText('Hay ids ocupados');
  await expect(dialog).toContainText('e2e_kid_otro');
  await dialog.getByRole('button', { name: 'Sobrescribir e importar' }).click();
  await success(page);
  const role = (await api('system/role?filter=name%3De2e_kid')).resource[0];
  expect(role.id).toBe(id);
  expect(role.description).toBe('del paquete');
  expect((await api('system/role?filter=name%3De2e_kid_otro')).resource).toHaveLength(0);
  await api(`system/role/${id}`, { method: 'DELETE' });
});

for (const lang of [
  { name: 'Go', type: 'go', code: 'c := event.Get("response.content").(map[string]any)\nc["e2e_compiled"] = "go"\n', bad: 'x := noExiste\n' },
  { name: 'Rust', type: 'rust', code: 'event["response"]["content"]["e2e_compiled"] = json!("rust");\n', bad: 'let x: i32 = "texto";\n' },
]) {
  test(`scripts: un script ${lang.name} se compila al guardar y modifica la respuesta`, async ({ page, api }) => {
    test.setTimeout(240_000);
    await page.goto('/admin/scripts');
    await page.locator('.ant-tree-title', { hasText: /^system\.environment$/ }).first().click();
    await page.locator('.ant-tree-title', { hasText: 'system.environment.get.post_process' }).first().click();
    await pick(page, page.locator('.ant-form .ant-select').first(), lang.name);
    await expect(page.getByText(/se compila en el servidor/)).toBeVisible();
    await page.getByLabel(/modificar/i).check();

    await monaco(page, page, lang.bad);
    await page.getByRole('button', { name: 'Compilar y guardar' }).click();
    await expect(page.getByText('Error de compilación')).toBeVisible({ timeout: 180_000 });
    await expect(page.locator('pre', { hasText: /line 1:/ })).toBeVisible();

    await monaco(page, page, lang.code);
    await page.getByRole('button', { name: 'Compilar y guardar' }).click();
    await expect(page.locator('.ant-message-success').last()).toBeVisible({ timeout: 180_000 });
    expect((await api('system/environment')).e2e_compiled).toBe(lang.type);

    await page.getByRole('button', { name: /Borrar/ }).click();
    await confirmPop(page);
    await expect.poll(async () => (await api('system/environment')).e2e_compiled).toBeUndefined();
  });
}

test('scripts: la lista de scripts creados abre el script directo', async ({ page, api }) => {
  const name = 'system.role.get.post_process';
  await api(`system/event_script/${name}`, { method: 'POST', body: { type: 'nodejs', is_active: false, content: '// e2e lista' } });
  await page.goto('/admin/scripts');
  const row = page.locator('.created-scripts .ant-table-row', { hasText: 'role.get' }).filter({ hasText: 'después' });
  await expect(row).toContainText('system');
  await expect(row).toContainText('No');
  // Junto al nombre del servicio va su tipo, corto y atenuado: "Sistema" para system, "SQLite" para db.
  await expect(row.locator('.service-kind')).toHaveText('Sistema');
  await api('system/event_script/db._table.get.pre_process', { method: 'POST', body: { type: 'nodejs', is_active: false, content: '// e2e tipo' } });
  await page.reload();
  const dbRow = page.locator('.created-scripts .ant-table-row', { hasText: '_table.get' });
  await expect(dbRow.locator('.service-kind')).toHaveText('SQLite');
  await api('system/event_script/db._table.get.pre_process', { method: 'DELETE' });
  await row.click();
  await expect(page.locator('.ant-card-head-title .mono')).toHaveText(name);
  await api(`system/event_script/${name}`, { method: 'DELETE' });
});

test('configuración: lenguajes de scripts con versión, ejecutable y variable del .env, sin edición', async ({ page }) => {
  await page.goto('/admin/config');
  await page.getByRole('tab', { name: 'Lenguajes de scripts' }).click();
  const node = page.locator('.script-engines .ant-table-row', { hasText: 'Node.js' });
  await expect(node).toContainText('Instalado');
  await expect(node).toContainText('DF_NODEJS_PATH');
  await expect(page.locator('.script-engines input')).toHaveCount(0);
});
