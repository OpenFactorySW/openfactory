import type { FastifyInstance } from '@openfactory/core';
import { adminAppUrl, hasAdminApp } from './static.ts';
import { SETUP_ERRORS, setupTexts } from './setup-texts.ts';
import { BadRequestException, ForbiddenException, escapeHtml, hashPassword, nowString, type Platform } from '@openfactory/core';

/** ¿Ya existe al menos un administrador? */
export async function hasAdmin(platform: Platform): Promise<boolean> {
  return !!(await platform.db('user').where('is_sys_admin', 1).first());
}

export interface FirstAdmin { email: string; password: string; password_confirmation?: string; name?: string; first_name?: string; last_name?: string }

/** Crea el primer administrador, como la pantalla /setup de DreamFactory. */
export async function createFirstAdmin(platform: Platform, data: FirstAdmin, opts: { allowIfExists?: boolean } = {}): Promise<number> {
  if (!opts.allowIfExists && (await hasAdmin(platform))) throw new ForbiddenException(SETUP_ERRORS.exists);
  const email = String(data.email ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException(SETUP_ERRORS.email);
  const pw = String(data.password ?? '');
  if (pw.length < 6) throw new BadRequestException(SETUP_ERRORS.short);
  if (data.password_confirmation !== undefined && data.password_confirmation !== pw) throw new BadRequestException(SETUP_ERRORS.mismatch);
  const first = data.first_name?.trim() || 'Admin';
  const last = data.last_name?.trim() || 'User';
  const name = data.name?.trim() || `${first} ${last}`;
  const now = nowString();
  const existing = await platform.db('user').where('email', email).first();
  const row = {
    name, first_name: first, last_name: last, email, username: email, password: await hashPassword(pw),
    is_sys_admin: 1, is_active: 1, confirm_code: null, last_modified_date: now,
  };
  if (existing) {
    await platform.db('user').where('id', existing.id).update(row);
    return Number(existing.id);
  }
  const [r] = await platform.db('user').insert({ ...row, created_date: now }, ['id']);
  return Number(typeof r === 'object' ? (r as { id: number }).id : r);
}

/**
 * Idioma de la instancia: el guardado en system_custom 'admin_locale' (Configuración → Idioma) o, si no hay,
 * OF_DEFAULT_LOCALE o inglés.
 */
async function instanceLocale(platform: Platform): Promise<string> {
  const valid = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z]{2}(-[A-Za-z]{2})?$/.test(v);
  let locale = valid(process.env.OF_DEFAULT_LOCALE) ? process.env.OF_DEFAULT_LOCALE : 'en';
  try {
    const row = await platform.db('system_custom').where('name', 'admin_locale').first();
    const raw = row?.value;
    let v: unknown = raw;
    if (typeof raw === 'string') { try { v = JSON.parse(raw); } catch { v = raw; } }
    if (valid(v)) locale = v;
  } catch { /* sin tabla o sin valor: predeterminado */ }
  return locale;
}

function layout(locale: string, body: string): string {
  const { lang, t } = setupTexts(locale);
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>OpenFactory · ${escapeHtml(t.title)}</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui,sans-serif;max-width:420px;margin:48px auto;padding:0 16px;color:#222}
label{display:block;margin:12px 0 4px}input{width:100%;padding:8px;box-sizing:border-box}
button{margin-top:16px;padding:10px 16px}.msg{color:#b00020}</style></head><body>
<h1>${escapeHtml(t.title)}</h1>${body}</body></html>`;
}

function formPage(locale: string, msg = ''): string {
  const { t } = setupTexts(locale);
  const e = escapeHtml;
  return layout(locale, `<p>${e(t.intro)}</p>
${msg ? `<p class="msg">${e(t.errors[msg] ?? msg)}</p>` : ''}
<form method="post" action="/setup">
<label>${e(t.firstName)}<input name="first_name" required></label>
<label>${e(t.lastName)}<input name="last_name" required></label>
<label>${e(t.email)}<input name="email" type="email" required></label>
<label>${e(t.password)}<input name="password" type="password" minlength="6" required></label>
<label>${e(t.confirm)}<input name="password_confirmation" type="password" minlength="6" required></label>
<button type="submit">${e(t.submit)}</button></form>`);
}

function createdPage(locale: string): string {
  const { t } = setupTexts(locale);
  return layout(locale, `<p>${escapeHtml(t.created)}</p><p><a href="/">${escapeHtml(t.signIn)}</a></p>`);
}

/** Rutas /setup: solo funcionan mientras no exista ningún administrador. */
export function registerSetupRoutes(app: FastifyInstance, platform: Platform): void {
  app.get('/setup', async (_req, reply) => {
    if (await hasAdmin(platform)) return reply.redirect('/');
    return reply.type('text/html; charset=utf-8').send(formPage(await instanceLocale(platform)));
  });
  app.post('/setup', async (req, reply) => {
    const body = (req.body ?? {}) as FirstAdmin;
    const wantsJson = String(req.headers['content-type'] ?? '').includes('application/json');
    try {
      const id = await createFirstAdmin(platform, body);
      if (wantsJson) return reply.status(201).send({ success: true, id });
      return reply.type('text/html; charset=utf-8').send(createdPage(await instanceLocale(platform)));
    } catch (e) {
      const err = e as { statusCode?: number; message: string; toJSON?: () => unknown };
      if (wantsJson) return reply.status(err.statusCode ?? 500).send(err.toJSON ? err.toJSON() : { error: { message: err.message } });
      return reply.status(err.statusCode ?? 500).type('text/html; charset=utf-8').send(formPage(await instanceLocale(platform), err.message));
    }
  });
  // Ajustes públicos de la instancia que la administración y el Launchpad necesitan antes del login.
  app.get('/openfactory/settings', async (_req, reply) =>
    reply.header('Cache-Control', 'no-store').send({ locale: await instanceLocale(platform) }));
  app.get('/', async (_req, reply) => {
    if (!(await hasAdmin(platform))) return reply.redirect('/setup');
    // Igual que DreamFactory: la raíz abre la app de administración.
    if (hasAdminApp()) return reply.redirect(adminAppUrl());
    return reply.send({ name: 'OpenFactory', api: '/api/v2', status: '/status' });
  });
}
