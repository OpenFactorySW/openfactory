import { test as base, expect, type Page } from '@playwright/test';
import { ADMIN, BASE } from '../env.ts';

export { expect };
export type Api = (path: string, opt?: { method?: string; body?: unknown }) => Promise<any>;

let cached: { token: string; session: unknown } | null = null;
async function adminSession() {
  if (!cached) {
    const r = await fetch(`${BASE}/api/v2/system/admin/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN) });
    const s = await r.json();
    cached = { token: s.session_token, session: s };
  }
  return cached;
}

/** Llamadas directas a la API con la sesión del administrador, para preparar datos y comprobar resultados. */
export async function makeApi(): Promise<Api> {
  const { token } = await adminSession();
  return async (path, opt = {}) => {
    const r = await fetch(`${BASE}/api/v2/${path}`, { method: opt.method ?? 'GET', headers: { 'X-DreamFactory-Session-Token': token, 'Content-Type': 'application/json' }, body: opt.body !== undefined ? JSON.stringify(opt.body) : undefined });
    const t = await r.text();
    try { return JSON.parse(t); } catch { return t; }
  };
}

/** Elige una opción en un Select de Ant Design escribiendo para filtrar (las listas son virtuales). */
export async function pick(page: Page, select: ReturnType<Page['locator']>, text: string) {
  await select.click();
  await page.keyboard.type(text);
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: text }).first().click();
}

/** Reemplaza el contenido del editor Monaco visible en `scope`. */
export async function monaco(page: Page, scope: ReturnType<Page['locator']> | Page, text: string) {
  await scope.locator('.monaco-editor').first().click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(text);
}

export const drawer = (page: Page) => page.locator('.ant-drawer-open .ant-drawer-section').last();
export const confirmPop = (page: Page) => page.locator('.ant-popconfirm .ant-btn-primary, .ant-popover .ant-btn-primary').first().click();
export const success = (page: Page) => expect(page.locator('.ant-message-success').last()).toBeVisible();

/** `page` ya con sesión de administrador; falla la prueba si hay errores de JavaScript en la página. */
export const test = base.extend<{ api: Api; jsErrors: string[] }>({
  jsErrors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) errors.push(m.text()); });
    await use(errors);
    expect(errors, 'errores de JavaScript en la página').toEqual([]);
  },
  page: async ({ page }, use) => {
    const { session } = await adminSession();
    await page.addInitScript((s) => { if (!localStorage.getItem('openfactory.session')) localStorage.setItem('openfactory.session', s); }, JSON.stringify(session));
    await use(page);
  },
  api: async ({}, use) => { await use(await makeApi()); },
});
