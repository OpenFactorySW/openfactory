import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Platform, getConfig, nowString } from '@openfactory/core';
import { migrate, seed } from '@openfactory/core/migrations';
import { registerSystem } from '../src/index.ts';
import { KEEP_PER_TASK, OUTPUT_LIMIT, clipOutput, cronMatches, isDue, overlapLockMinutes, parseCron, runStatus, runTask, taskIsDue } from '../src/scheduler.ts';

describe('reglas del scheduler', () => {
  it('frecuencia como cron */N', () => {
    expect(isDue(5, 0)).toBe(true);
    expect(isDue(5, 10)).toBe(true);
    expect(isDue(5, 12)).toBe(false);
    expect(isDue(1, 37)).toBe(true);
    expect(isDue(90, 0)).toBe(true);
    expect(isDue(90, 30)).toBe(false);
  });
  it('candado: dos intervalos y al menos 10 minutos', () => {
    expect(overlapLockMinutes(1)).toBe(10);
    expect(overlapLockMinutes(30)).toBe(60);
    expect(overlapLockMinutes(240)).toBe(120);
  });
  it('salida recortada a 16 KB sin NUL', () => {
    expect(Buffer.byteLength(clipOutput('ñ'.repeat(OUTPUT_LIMIT)))).toBeLessThanOrEqual(OUTPUT_LIMIT);
    expect(clipOutput('a\0b')).toBe('ab');
  });
});

describe('programación por días y hora', () => {
  // Lunes 14/12/2026 09:00 en Lima = 14:00 UTC.
  const lunes9Lima = new Date('2026-12-14T14:00:00Z');
  it('lunes y martes a las 9:00 en America/Lima', () => {
    expect(cronMatches('0 9 * * 1,2', lunes9Lima, 'America/Lima')).toBe(true);
    expect(cronMatches('0 9 * * 1,2', new Date('2026-12-15T14:00:00Z'), 'America/Lima')).toBe(true);
    expect(cronMatches('0 9 * * 1,2', new Date('2026-12-16T14:00:00Z'), 'America/Lima')).toBe(false);
    expect(cronMatches('0 9 * * 1,2', new Date('2026-12-14T09:00:00Z'), 'America/Lima')).toBe(false);
    expect(cronMatches('0 9 * * 1,2', lunes9Lima, 'UTC')).toBe(false);
    expect(cronMatches('30 8-17/3 * * 1-5', new Date('2026-12-14T16:30:00Z'), 'America/Lima')).toBe(true);
    expect(cronMatches('0 0 * * 7', new Date('2026-12-13T05:00:00Z'), 'America/Lima')).toBe(true);
  });
  it('sin cron usa frequency, como DF', () => {
    expect(taskIsDue({ frequency: 5, cron: null }, new Date('2026-12-14T14:10:00Z'))).toBe(true);
    expect(taskIsDue({ frequency: 5, cron: '' }, new Date('2026-12-14T14:11:00Z'))).toBe(false);
    expect(taskIsDue({ frequency: 1, cron: '0 9 * * 1', timezone: 'America/Lima' }, new Date('2026-12-14T14:01:00Z'))).toBe(false);
  });
  it('rechaza expresiones inválidas', () => {
    expect(() => parseCron('0 9 * *')).toThrow();
    expect(() => parseCron('61 9 * * 1')).toThrow();
    expect(() => parseCron('0 9 * * lunes')).toThrow();
  });
});

describe('ejecución de tareas', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-sched-'));
  let platform: Platform;
  let systemId: number;
  const newTask = async (name: string, component: string) => {
    const [row] = await platform.db('scheduler_tasks').insert({ name, service_id: systemId, component, verb_mask: 1, frequency: 1, is_active: 1, created_date: nowString(), last_modified_date: nowString() }).returning('id');
    return (await platform.db('scheduler_tasks').where('id', typeof row === 'object' ? row.id : row).first())!;
  };

  beforeAll(async () => {
    process.env.APP_KEY = 'base64:' + Buffer.alloc(32, 7).toString('base64');
    process.env.DB_CONNECTION = 'sqlite';
    process.env.DB_DATABASE = join(dir, 'sys.sqlite');
    process.env.OF_SCHEDULER_ENABLED = 'false';
    platform = new Platform(getConfig());
    await migrate(platform.db);
    await seed(platform.db);
    registerSystem(platform);
    systemId = Number((await platform.db('service').where('name', 'system').first())!.id);
  });
  afterAll(async () => { await platform.close(); rmSync(dir, { recursive: true, force: true }); });

  it('un éxito guarda la ejecución sin salida y no deja log', async () => {
    const task = await newTask('ok', 'role');
    const r = await runTask(platform, task);
    expect(r?.statusCode).toBe(200);
    const runs = await platform.db('task_run').where('task_id', task.id);
    expect(runs).toHaveLength(1);
    expect(runs[0].output).toBeNull();
    expect(Number(runs[0].status_code)).toBe(200);
    expect(await platform.db('task_log').where('task_id', task.id).first()).toBeUndefined();
    const st = await runStatus(platform.db, task);
    expect(st.is_running).toBe(false);
    expect((st.last_success as { status_code: number }).status_code).toBe(200);
    expect(st.last_failure).toBeNull();
  });

  it('una falla guarda la salida y el log, que se borra al volver a funcionar', async () => {
    const task = await newTask('falla', 'role/999999');
    const r = await runTask(platform, task);
    expect(r?.statusCode).toBe(404);
    const log = await platform.db('task_log').where('task_id', task.id).first();
    expect(Number(log.status_code)).toBe(404);
    expect(String(log.content)).toContain('999999');
    await platform.db('scheduler_tasks').where('id', task.id).update({ component: 'role' });
    await runTask(platform, { ...task, component: 'role' });
    expect(await platform.db('task_log').where('task_id', task.id).first()).toBeUndefined();
  });

  it('no corre dos veces a la vez y cierra ejecuciones que no terminaron', async () => {
    const task = await newTask('candado', 'role');
    await platform.db('task_run').insert({ task_id: task.id, started_at: nowString() });
    expect(await runTask(platform, task)).toBeNull();
    expect((await runStatus(platform.db, task)).is_running).toBe(true);
    // Una ejecución abierta más vieja que el candado se da por muerta.
    await platform.db('task_run').where('task_id', task.id).update({ started_at: nowString(new Date(Date.now() - 11 * 60_000)) });
    expect((await runTask(platform, task))?.statusCode).toBe(200);
    const runs = await platform.db('task_run').where('task_id', task.id).orderBy('id');
    expect(runs.map((x) => Number(x.status_code))).toEqual([500, 200]);
    expect(runs[0].output).toBe('Run did not finish');
  });

  it(`conserva solo las últimas ${KEEP_PER_TASK} ejecuciones`, async () => {
    const task = await newTask('historial', 'role');
    const old = Array.from({ length: KEEP_PER_TASK + 5 }, () => ({ task_id: task.id, started_at: nowString(), finished_at: nowString(), status_code: 200 }));
    for (let i = 0; i < old.length; i += 50) await platform.db('task_run').insert(old.slice(i, i + 50));
    await runTask(platform, task);
    expect(Number((await platform.db('task_run').where('task_id', task.id).count({ n: '*' }))[0].n)).toBe(KEEP_PER_TASK);
  });
});
