import { afterEach, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { createDb } from '../src/db.ts';
import { migrate, seed } from '../migrations/index.ts';

const open: Knex[] = [];
function memory(): Knex {
  const db = createDb({ client: 'sqlite', database: ':memory:' });
  open.push(db);
  return db;
}
/** Deja la base como la tendría DreamFactory: sus tablas y datos, sin nada propio de OpenFactory. */
async function dreamfactoryDb(): Promise<Knex> {
  const db = memory();
  await migrate(db);
  await seed(db);
  for (const t of ['task_run', 'task_log', 'scheduler_tasks', 'of_cache', 'of_migrations', 'of_migrations_lock']) await db.schema.dropTable(t);
  return db;
}

afterEach(async () => { for (const db of open.splice(0)) await db.destroy(); });

describe('migrar sobre una base de DreamFactory existente', () => {
  it('agrega solo las tablas que faltan y conserva los datos', async () => {
    const db = await dreamfactoryDb();
    await db('role').insert({ name: 'lector' });
    await db.schema.dropTable('cassandra_config');
    const services = await db('service').select();

    expect(await migrate(db)).toHaveLength(5);
    expect(await db('role').pluck('name')).toEqual(['lector']);
    expect(await db('service').select()).toEqual(services);
    for (const t of ['cassandra_config', 'scheduler_tasks', 'of_cache']) expect(await db.schema.hasTable(t), t).toBe(true);
    expect(await seed(db)).toEqual([]);
    expect(await migrate(db)).toEqual([]);
  });

  it('rechaza tablas que no son de DreamFactory 2.14.2 sin cambiar nada', async () => {
    const db = memory();
    await db.schema.createTable('user', (t) => { t.increments('id'); t.string('email'); });
    await expect(migrate(db)).rejects.toThrow(/do not match DreamFactory 2\.14\.2.*user\.name/);
    expect(await db.schema.hasTable('role')).toBe(false);
    expect(await db.schema.hasTable('user')).toBe(true);
  });

  it('siembra lo que falta aunque sus ids estén ocupados', async () => {
    const db = await dreamfactoryDb();
    await db('service').where('name', 'email').delete();
    await db('service').insert({ id: 6, name: 'ventas', label: 'Ventas', type: 'mysql' });
    await db('system_config').delete();
    await migrate(db);

    expect(await seed(db)).toEqual(['service:email', 'system_config']);
    expect((await db('service').where('id', 6).first()).name).toBe('ventas');
    const email = await db('service').where('name', 'email').first();
    expect((await db('system_config').first()).invite_email_service_id).toBe(email.id);
  });
});
