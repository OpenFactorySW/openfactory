import { afterAll, describe, expect, it } from 'vitest';
import knex from 'knex';
import { DatabaseCache } from '../src/cache.ts';
import { migrate } from '../migrations/index.ts';

describe('caché en la BD de sistema (of_cache)', () => {
  const db = knex({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  afterAll(() => db.destroy());

  it('guarda, actualiza, vence y borra', async () => {
    await migrate(db);
    const a = new DatabaseCache(db);
    const b = new DatabaseCache(db); // otro proceso sobre la misma BD
    await a.put('jwt-blacklist:x', true, 60);
    expect(await b.get('jwt-blacklist:x')).toBe(true);
    await a.put('obj', { n: 1, l: [1, 2] });
    await b.put('obj', { n: 2 });
    expect(await a.get('obj')).toEqual({ n: 2 });
    await db('of_cache').where('key', 'jwt-blacklist:x').update({ expiration: Math.floor(Date.now() / 1000) - 1 });
    expect(await b.get('jwt-blacklist:x')).toBeUndefined();
    expect(await a.forget('obj')).toBe(true);
    expect(await a.has('obj')).toBe(false);
    await a.put('k1', 1); await a.put('k2', 2);
    await b.flush();
    expect(await a.get('k1')).toBeUndefined();
  });
});
