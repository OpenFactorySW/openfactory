import { Worker } from 'node:worker_threads';
import { internalRequest, PlainException, type Row } from '@openfactory/core';
import { libraryPaths, scriptResponse, scriptTimeout, type Engine, type EngineResult, type EngineRun } from './common.ts';

/**
 * Motor v8js. DreamFactory usa la extensión V8Js de PHP; aquí el script corre en un contexto
 * de node:vm dentro de un worker, con platform.api síncrono como en V8Js.
 */
export const v8Engine: Engine = {
  run(r: EngineRun): Promise<EngineResult> {
    const sab = new SharedArrayBuffer(4);
    const flag = new Int32Array(sab);
    const { port1, port2 } = new MessageChannel();
    const timeout = scriptTimeout();
    const worker = new Worker(new URL('./v8-worker.mjs', import.meta.url), {
      workerData: {
        script: r.script, event: r.data, platform: r.platform, identifier: r.identifier, sab, port: port2,
        libraryPaths: libraryPaths(), timeoutMs: timeout,
      },
      transferList: [port2 as never],
      resourceLimits: { maxOldGenerationSizeMb: Number(process.env.DF_SCRIPT_MEMORY_MB ?? 256) },
    });
    return new Promise((resolve, reject) => {
      let finished = false;
      const end = () => { finished = true; clearTimeout(timer); port1.close(); void worker.terminate(); };
      const timer = setTimeout(() => {
        if (finished) return;
        end();
        reject(new PlainException(`Timeout while running script '${r.identifier}'.`));
      }, timeout + 5000);
      worker.on('message', (m: Row) => {
        if (m.type === 'api') {
          const o = (m.options ?? {}) as Row;
          void internalRequest(r.ctx, String(m.method), String(m.path), m.payload, {
            parameters: (o.parameters ?? undefined) as Row | undefined,
            headers: (o.headers ?? undefined) as Record<string, string> | undefined,
          }).then((res) => {
            port1.postMessage(JSON.parse(JSON.stringify(scriptResponse(res))));
            Atomics.store(flag, 0, 1);
            Atomics.notify(flag, 0);
          });
        } else if (m.type === 'done') {
          end();
          resolve({ result: m.result, output: (m.output as string[]) ?? [], store: m.store as Row });
        }
      });
      worker.on('error', (e) => { if (!finished) { end(); reject(new PlainException(`Exception executing javascript: ${e.message}`)); } });
      worker.on('exit', (code) => { if (!finished) { end(); reject(new PlainException(`Script '${r.identifier}' stopped unexpectedly (exit code ${code}).`)); } });
    });
  },
};
