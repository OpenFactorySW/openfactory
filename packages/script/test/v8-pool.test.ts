import { afterAll, describe, expect, it } from 'vitest';
import { v8Engine, v8Pool } from '../src/engines/v8.ts';
import type { EngineRun } from '../src/engines/common.ts';

const run = (script: string, extra: Partial<EngineRun> = {}) =>
  v8Engine.run({ identifier: 'test.v8', script, data: { request: {} }, platform: { store: {} }, config: {}, ctx: {} as never, ...extra });

describe('motor v8js con pool de workers', () => {
  afterAll(() => v8Pool.close());

  it('ejecuta y devuelve resultado, salida y store', async () => {
    const r = await run('console.log("hola", {a: 1}); platform.store.set("k", 2); return event.request ? 41 + 1 : 0;');
    expect((r.result as { script_result: number }).script_result).toBe(42);
    expect(r.output).toEqual(['hola {"a":1}']);
    expect(r.store).toEqual({ k: 2 });
  });

  it('no deja variables globales ni store entre ejecuciones', async () => {
    await run('globalThis.fuga = 1; leak2 = 2; Object.prototype.contaminado = true; platform.store.set("x", 1);');
    const r = await run('return [typeof fuga, typeof leak2, ({}).contaminado === undefined, platform.store.get("x")];');
    expect((r.result as { script_result: unknown }).script_result).toEqual(['undefined', 'undefined', true, null]);
  });

  it('reutiliza los workers', async () => {
    for (let i = 0; i < 20; i++) await run('return 1;');
    expect(v8Pool.stats().workers).toBeLessThanOrEqual(4);
    const t = performance.now();
    for (let i = 0; i < 50; i++) await run('return 1;');
    expect((performance.now() - t) / 50).toBeLessThan(10);
  });

  it('atiende más scripts simultáneos que workers', async () => {
    const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => run(`return ${i};`)));
    expect(rs.map((r) => (r.result as { script_result: number }).script_result)).toEqual([...Array(12).keys()]);
    expect(v8Pool.stats().workers).toBeLessThanOrEqual(4);
  });

  it('corta un script que no termina y el worker sigue sirviendo', async () => {
    process.env.DF_SCRIPT_TIMEOUT = '1';
    const r = await run('while (true) {}');
    delete process.env.DF_SCRIPT_TIMEOUT;
    expect((r.result as { exception: { message: string } }).exception.message).toBe("Timeout while running script 'test.v8'.");
    const ok = await run('return "sigue";');
    expect((ok.result as { script_result: string }).script_result).toBe('sigue');
  }, 15000);

  it('un script que agota la memoria falla sin tumbar el pool', async () => {
    process.env.DF_SCRIPT_MEMORY_MB = '32';
    await v8Pool.close();
    await expect(run('const a = []; while (true) a.push(new Array(100000).fill("x"));')).rejects.toThrow(/stopped unexpectedly|Exception executing javascript/);
    delete process.env.DF_SCRIPT_MEMORY_MB;
    const ok = await run('return "otra vez";');
    expect((ok.result as { script_result: string }).script_result).toBe('otra vez');
  }, 30000);
});
