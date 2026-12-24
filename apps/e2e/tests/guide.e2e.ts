import { BASE } from '../env.ts';
import { expect, pick, test } from './fixtures.ts';

const LANGS = ['en', 'pt-BR', 'fr', 'de', 'zh-CN', 'ja'];
const VARS = /\{(name|base|label|type|table|port|topic|provider|console|program|env)\}/g;

/** Lo que no se traduce de una guía: bloques de código, variables, títulos y elementos de lista. */
function shape(s: string): string {
  return JSON.stringify({
    refs: (s.match(/^@@.*$/gm) ?? []).sort(),
    vars: [...new Set(s.match(VARS) ?? [])].sort(),
    heads: (s.match(/^### /gm) ?? []).length,
    items: (s.match(/^(- |\d+\. )/gm) ?? []).length,
  });
}

test('Guía: los seis idiomas tienen las mismas guías que el español', async () => {
  const load = async (l: string) => (await import(`../../admin/src/guides/${l}.ts`)).default as { families: Record<string, string>; types: Record<string, string> };
  const es = await load('es');
  for (const l of LANGS) {
    const t = await load(l);
    for (const k of ['families', 'types'] as const) {
      expect(Object.keys(t[k]).sort(), `${l} ${k}`).toEqual(Object.keys(es[k]).sort());
      for (const key of Object.keys(es[k])) expect(shape(t[k][key]), `${l} ${k}.${key}`).toBe(shape(es[k][key]));
    }
  }
});

test('Guía: pestaña en Servicios con cómo levantarlo, configurarlo y usarlo', async ({ page }) => {
  await page.goto('/admin/services/new');
  await pick(page, page.locator('.ant-select', { hasText: 'Elige un tipo' }), 'Apache Kafka');
  await page.locator('#name').fill('guia_kafka');
  await page.getByRole('tab', { name: 'Guía' }).click();
  const guide = page.locator('.guide');
  await expect(guide.getByRole('heading', { name: 'Levantarlo en local' })).toBeVisible();
  await expect(guide.locator('pre').first()).toContainText('docker run -d --name kafka -p 9092:9092 apache/kafka');
  // El nombre del servicio y la URL de la instancia se completan en los ejemplos.
  await expect(guide).toContainText(`${BASE}/api/v2/guia_kafka/publish/orders`);
  await expect(guide).toContainText('guia_kafka.message.post.pre_process');

  // Un tipo sin imagen de Docker omite esa parte y muestra la suya.
  await pick(page, page.locator('.ant-select', { hasText: 'Apache Kafka' }), 'SAP SQL Anywhere');
  await expect(guide).toContainText('pnpm --filter @openfactory/sqldb add sqlanywhere');
  await expect(guide.locator('pre', { hasText: 'docker run' })).toHaveCount(0);

  // Un tipo del catálogo que aún no está implementado lo dice.
  await pick(page, page.locator('.ant-select', { hasText: 'SAP SQL Anywhere' }), 'AWS Redshift DB');
  await expect(guide).toContainText('501');
});
