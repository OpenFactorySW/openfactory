import { afterEach, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { Platform, createHttpServer, getConfig } from '@openfactory/core';
import { migrate, seed } from '@openfactory/core/migrations';
import { registerSetupRoutes } from '../src/setup.ts';
import { SETUP_ERRORS, setupTexts } from '../src/setup-texts.ts';

const close: (() => Promise<unknown>)[] = [];
afterEach(async () => { delete process.env.OF_DEFAULT_LOCALE; for (const c of close.splice(0)) await c(); });

async function start() {
  Object.assign(process.env, { APP_KEY: `base64:${randomBytes(32).toString('base64')}`, DB_CONNECTION: 'sqlite', DB_DATABASE: ':memory:' });
  const platform = new Platform(getConfig());
  await migrate(platform.db);
  await seed(platform.db);
  const app = await createHttpServer(platform);
  registerSetupRoutes(app, platform);
  close.push(() => app.close(), () => platform.db.destroy());
  const post = (over: Record<string, string> = {}, type = 'application/x-www-form-urlencoded') => {
    const data = { first_name: 'Ana', last_name: 'Ruiz', email: 'ana@example.com', password: 'secreta1', password_confirmation: 'secreta1', ...over };
    return app.inject({ method: 'POST', url: '/setup', headers: { 'content-type': type }, payload: type.includes('json') ? JSON.stringify(data) : new URLSearchParams(data).toString() });
  };
  return { app, platform, post, page: async () => (await app.inject('/setup')).body };
}

describe('página /setup', () => {
  it('sale en inglés si no se configuró un idioma, y con uno desconocido', async () => {
    const { page, post } = await start();
    expect(await page()).toContain('<html lang="en">');
    expect(await page()).toContain('Create the first administrator account.');
    process.env.OF_DEFAULT_LOCALE = 'it';
    expect(await page()).toContain('<html lang="en">');
    delete process.env.OF_DEFAULT_LOCALE;
    expect((await post({ password_confirmation: 'otra' })).body).toContain(SETUP_ERRORS.mismatch);
    const ok = await post();
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain('Administrator created.');
  });

  it('usa OF_DEFAULT_LOCALE, también en los errores; la API los devuelve en inglés', async () => {
    process.env.OF_DEFAULT_LOCALE = 'es';
    const { page, post } = await start();
    expect(await page()).toContain('Crea la cuenta del primer administrador.');
    const bad = await post({ password: 'abc', password_confirmation: 'abc' });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain('La contraseña debe tener al menos 6 caracteres.');
    expect((await post({ email: 'x' }, 'application/json')).json().error.message).toBe(SETUP_ERRORS.email);
  });

  it('usa el idioma guardado en la instancia antes que OF_DEFAULT_LOCALE', async () => {
    process.env.OF_DEFAULT_LOCALE = 'es';
    const { app, platform, page } = await start();
    await platform.db('system_custom').insert({ name: 'admin_locale', value: JSON.stringify('fr') });
    expect(await page()).toContain('<html lang="fr">');
    expect((await app.inject('/openfactory/settings')).json()).toEqual({ locale: 'fr' });
  });

  it('todos los idiomas traducen todos los errores', () => {
    for (const l of ['es', 'pt-BR', 'fr', 'de', 'zh-CN', 'ja']) {
      expect(setupTexts(l).lang).toBe(l);
      expect(Object.keys(setupTexts(l).t.errors).sort()).toEqual(Object.values(SETUP_ERRORS).sort());
    }
  });
});
