import { describe, expect, it } from 'vitest';
import knex from 'knex';
import { applyFilter, parseFilter } from '../src/filter.ts';
import { SessionContext } from '../src/session.ts';
import { RestException, escapeHtml } from '../src/errors.ts';
import { decrypt, encrypt, generateAppKey } from '../src/crypto.ts';
import { JwtManager, TokenInvalidError, md5 } from '../src/jwt.ts';
import { MemoryCache } from '../src/cache.ts';

describe('filtros', () => {
  const qb = () => knex({ client: 'better-sqlite3', useNullAsDefault: true })('role');
  const sql = (f: string) => { const q = qb(); applyFilter(q, f, { columns: ['id', 'name', 'is_active'], booleans: ['is_active'] }); return q.toString(); };

  it('arma comparaciones, like e in', () => {
    expect(sql("name like 'edi%'")).toContain("`name` like 'edi%'");
    expect(sql('id in (1,2)')).toContain('`id` in (1, 2)');
    expect(sql('(is_active = true) and (id > 1)')).toContain('`is_active` = 1');
  });

  it('rechaza columnas desconocidas', () => {
    expect(() => sql('secreto = 1')).toThrow(RestException);
  });

  it('parsea is null y not', () => {
    expect(parseFilter('name is null')).toMatchObject({ k: 'cmp', op: 'is null' });
    expect(parseFilter('not (id = 1)')).toMatchObject({ k: 'not' });
  });
});

describe('permisos de rol', () => {
  const s = new SessionContext();
  s.user = { id: 2, name: 'x', username: null, first_name: null, last_name: null, email: 'x@y.z', is_sys_admin: false, last_login_date: null };
  s.role = {
    id: 1, name: 'r', is_active: true, services: [
      { service: 'system', component: 'role/*', verb_mask: 3, requestor_mask: 1, filters: null, filter_op: 'and' },
      { service: 'system', component: 'role/5', verb_mask: 1, requestor_mask: 1, filters: null, filter_op: 'and' },
      { service: 'system', component: '*', verb_mask: 1, requestor_mask: 1, filters: null, filter_op: 'and' },
    ],
  };

  it('el componente exacto gana sobre el comodín', () => {
    expect(s.getServicePermissions('system', 'role/5')).toBe(1);
    expect(s.getServicePermissions('system', 'role/7')).toBe(3);
    expect(s.getServicePermissions('system', 'app')).toBe(1);
  });

  it('arma el mensaje de DreamFactory', () => {
    expect(() => s.checkServicePermission('DELETE', 'system', 'role/7', () => false))
      .toThrow("DELETE access to component 'role/7' of service 'system' is not allowed by this user's role.");
  });
});

describe('utilidades', () => {
  it('escapa como htmlspecialchars', () => {
    expect(escapeHtml(`'a' "b"`)).toBe('&#039;a&#039; &quot;b&quot;');
  });

  it('cifra y descifra con la APP_KEY', () => {
    const key = generateAppKey();
    expect(decrypt(encrypt('hola', key), key)).toBe('hola');
  });

  it('firma y verifica JWT', async () => {
    const jwt = new JwtManager({ secret: 'base64:abc', ttlMinutes: 60, refreshTtlMinutes: 20160, blacklist: new MemoryCache() });
    const { token } = await jwt.make(1, 'a@b.c', false, 'http://x');
    const p = await jwt.verify(token);
    expect(p.sub).toBe(md5('a@b.c'));
    await jwt.invalidate(token);
    await expect(jwt.verify(token)).rejects.toThrow('blacklisted');
    await expect(jwt.verify(token.slice(0, -2) + 'xx')).rejects.toBeInstanceOf(TokenInvalidError);
  });
});

describe('contraseñas bcrypt', () => {
  it('genera $2y$ costo 10 y verifica hashes de Laravel', async () => {
    const { hashPassword, checkPassword } = await import('../src/auth.ts');
    const h = await hashPassword('Passw0rd!');
    expect(h.startsWith('$2y$10$')).toBe(true);
    expect(await checkPassword('Passw0rd!', h)).toBe(true);
    expect(await checkPassword('otra', h)).toBe(false);
    // Hash de Laravel para "password" (documentación de Laravel)
    expect(await checkPassword('password', '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi')).toBe(true);
    expect(await checkPassword('password', h.replace(/^\$2y\$/, '$2b$'))).toBe(false);
    expect(await checkPassword('x', 'no-es-un-hash')).toBe(false);
    expect(await checkPassword('x', null)).toBe(false);
  });
});
