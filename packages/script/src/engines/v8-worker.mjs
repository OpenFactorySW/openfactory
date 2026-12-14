// Motor "v8js": ejecuta scripts en contextos aislados de V8 (node:vm) dentro de un worker reutilizable.
// El worker vive en un pool (v8.ts) y atiende un script a la vez. Cada ejecución recibe un contexto vm
// nuevo, con su propio sandbox, salida, store y caché de require(); nada del script anterior queda visible.
// Las llamadas a platform.api son síncronas, como en V8Js: el worker se bloquea con Atomics.wait
// mientras el hilo principal atiende la petición y le devuelve el resultado por un MessagePort.
import { parentPort, receiveMessageOnPort } from 'node:worker_threads';
import vm from 'node:vm';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

function fmt(v) {
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}

/** Ejecuta un script en un contexto vm nuevo y devuelve { result, output, store }. */
function runJob(job) {
  const { id, script, event, platform: pdata, identifier, sab, port, libraryPaths, timeoutMs } = job;
  const flag = new Int32Array(sab);
  const output = [];
  const store = { ...(pdata.store ?? {}) };

  function call(method, path, payload, options) {
    Atomics.store(flag, 0, 0);
    parentPort.postMessage({ type: 'api', id, method: String(method).toUpperCase(), path: String(path), payload: payload === undefined ? null : JSON.parse(JSON.stringify(payload)), options: options ? JSON.parse(JSON.stringify(options)) : {} });
    Atomics.wait(flag, 0, 0);
    const m = receiveMessageOnPort(port);
    return m ? m.message : null;
  }

  const api = {
    call: (verb, path, payload, options) => call(verb, path, payload, options),
    get: (path, payload, options) => call('GET', path, payload, options),
    post: (path, payload, options) => call('POST', path, payload, options),
    put: (path, payload, options) => call('PUT', path, payload, options),
    patch: (path, payload, options) => call('PATCH', path, payload, options),
    delete: (path, payload, options) => call('DELETE', path, payload, options),
  };

  const platform = {
    api,
    config: pdata.config ?? {},
    session: pdata.session ?? {},
    store: {
      get: (k, def = null) => (k in store ? store[k] : def),
      set: (k, v) => { store[k] = v; },
    },
  };

  const log = (...a) => output.push(a.map(fmt).join(' '));
  const sandbox = {
    console: { log, info: log, warn: log, error: log, debug: log },
    print: log,
    var_dump: (...a) => output.push(a.map((x) => JSON.stringify(x, null, 2)).join('\n')),
    DSP: { platform },
    platform,
  };
  const context = vm.createContext(sandbox);

  // require(): módulos de las carpetas de librerías de scripts (storage/scripting), como el module loader de V8Js.
  // La caché es de esta ejecución: un módulo no conserva estado entre scripts, igual que con un worker nuevo.
  const cache = new Map();
  sandbox.require = function require(name) {
    const mod = String(name).replace(/['"]/g, '').replace(/^\/+/, '');
    if (cache.has(mod)) return cache.get(mod).exports;
    for (const dir of libraryPaths) {
      for (const cand of [mod, `${mod}.js`]) {
        const file = resolve(join(dir, cand));
        if (!file.startsWith(resolve(dir)) || !existsSync(file)) continue;
        const module = { exports: {} };
        cache.set(mod, module);
        const fn = vm.runInContext(`(function (exports, module, require) {\n${readFileSync(file, 'utf8')}\n})`, context, { filename: file });
        fn(module.exports, module, sandbox.require);
        return module.exports;
      }
    }
    throw new Error(`The module "${mod}" could not be found in any known locations.`);
  };

  const wrapped = `
(function () {
  var _event = ${JSON.stringify(event)};
  try {
    _event.script_result = (function (event, platform) {
${script}
;
    })(_event, DSP.platform);
  } catch (_ex) {
    _event.script_result = { error: _ex && _ex.message ? _ex.message : String(_ex) };
    _event.exception = { message: _ex && _ex.message ? _ex.message : String(_ex), code: _ex && _ex.code ? _ex.code : 500 };
  }
  return _event;
})();
`;

  let result;
  try {
    result = vm.runInContext(wrapped, context, { filename: identifier, timeout: timeoutMs });
    result = JSON.parse(JSON.stringify(result ?? null));
  } catch (e) {
    const msg = e && e.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' ? `Timeout while running script '${identifier}'.` : `Exception executing javascript: ${e && e.message ? e.message : String(e)}`;
    result = { exception: { message: msg, code: 500 } };
  }
  port.close();
  return { result, output, store };
}

parentPort.on('message', (job) => {
  if (!job || job.type !== 'run') return;
  const r = runJob(job);
  parentPort.postMessage({ type: 'done', id: job.id, ...r });
});
