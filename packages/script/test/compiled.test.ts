import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { goEngine, rustEngine } from '../src/engines/compiled.ts';
import { MARK } from '../src/engines/common.ts';

const has = (cmd: string) => spawnSync(cmd, ['--version'], { stdio: 'ignore' }).status === 0 || spawnSync(cmd, ['version'], { stdio: 'ignore' }).status === 0;
let dir = '';
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'of-compiled-')); process.env.DF_SCRIPT_CACHE = dir; });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); delete process.env.DF_SCRIPT_CACHE; });

/** Corre el binario como lo hace el motor: evento por stdin, evento de vuelta en la línea con MARK. */
function runBinary(binary: unknown, event: unknown, store: unknown = {}) {
  const bin = binary as string;
  const out = execFileSync(bin, [], { input: JSON.stringify({ event, platform: { config: {}, session: {}, store }, token: 't', base: 'http://127.0.0.1:1', prefix: '/api/v2' }) }).toString();
  const line = out.split('\n').find((l) => l.startsWith(MARK))!;
  return JSON.parse(line.slice(MARK.length));
}

describe.skipIf(!has('go'))('motor Go', () => {
  it('modifica el evento, guarda en store y devuelve el resultado', async () => {
    const bin = await goEngine.prepare(`c := event.Get("response.content").(map[string]any)
c["go"] = strings.ToUpper("ok")
platform.Store.Set("n", 2)
return event.Get("request.method")`);
    const ev = runBinary(bin, { request: { method: 'GET' }, response: { content: { a: 1 } } });
    expect(ev.response.content).toEqual({ a: 1, go: 'OK' });
    expect(ev.script_result).toBe('GET');
    expect(ev.__store).toEqual({ n: 2 });
    // Mismo código: sale de la caché sin compilar.
    expect(await goEngine.prepare(`c := event.Get("response.content").(map[string]any)
c["go"] = strings.ToUpper("ok")
platform.Store.Set("n", 2)
return event.Get("request.method")`)).toBe(bin);
  }, 120_000);

  it('un panic queda como exception en el evento', async () => {
    const ev = runBinary(await goEngine.prepare('panic("fallo")'), {});
    expect(ev.exception).toEqual({ message: 'fallo', code: 500 });
  }, 120_000);

  it('los errores de compilación traen la línea del script', async () => {
    await expect(goEngine.prepare('x := 1\ny := noExiste')).rejects.toThrow(/line 2:\d+: undefined: noExiste/);
  }, 120_000);
});

describe.skipIf(!has('cargo'))('motor Rust', () => {
  it('modifica el evento y devuelve el resultado', async () => {
    const bin = await rustEngine.prepare(`event["response"]["content"]["rust"] = json!("ok");
platform.store.set("n", json!(3));
return json!({"m": event["request"]["method"].clone()});`);
    const ev = runBinary(bin, { request: { method: 'POST' }, response: { content: {} } });
    expect(ev.response.content).toEqual({ rust: 'ok' });
    expect(ev.script_result).toEqual({ m: 'POST' });
    expect(ev.__store).toEqual({ n: 3 });
  }, 300_000);

  it('un panic queda como exception en el evento', async () => {
    const ev = runBinary(await rustEngine.prepare('panic!("fallo");'), {});
    expect(ev.exception.message).toBe('fallo');
  }, 300_000);

  it('los errores de compilación traen la línea del script', async () => {
    await expect(rustEngine.prepare('let a = 1;\nlet x: i32 = "texto";')).rejects.toThrow(/line 2:14: error\[E0308\]/);
  }, 300_000);
});
