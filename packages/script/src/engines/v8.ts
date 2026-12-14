import { availableParallelism } from 'node:os';
import { MessageChannel, Worker, type MessagePort } from 'node:worker_threads';
import { inClusterWorker, internalRequest, PlainException, type Row } from '@openfactory/core';
import { libraryPaths, scriptResponse, scriptTimeout, type Engine, type EngineResult, type EngineRun } from './common.ts';

/**
 * Motor v8js. DreamFactory usa la extensión V8Js de PHP; aquí el script corre en un contexto
 * de node:vm dentro de un worker, con platform.api síncrono como en V8Js.
 *
 * Los workers se reutilizan (pool): crear un hilo cuesta unos 25 ms y un contexto vm nuevo
 * menos de 1 ms. Cada ejecución tiene su propio contexto, así que un script no ve variables,
 * store ni módulos del anterior. Límites que se mantienen:
 * - memoria: cada worker tiene DF_SCRIPT_MEMORY_MB de heap; si un script lo agota, el worker
 *   muere, la petición falla y el pool crea otro.
 * - tiempo: node:vm corta el script a los DF_SCRIPT_TIMEOUT segundos; si el hilo no responde
 *   (por ejemplo, esperando una llamada a platform.api), se termina 5 s después y se reemplaza.
 * Variables: DF_SCRIPT_V8_POOL (workers libres que se conservan, por defecto los núcleos hasta 4, o 2 por proceso en modo cluster;
 * 0 = un worker nuevo por script, como antes) y DF_SCRIPT_V8_MAX_RUNS (ejecuciones antes de
 * reciclar un worker, 1000). Con más scripts simultáneos que workers, esperan en cola; si uno
 * espera más de 50 ms se crea un hilo extra (evita bloqueos entre scripts que se llaman entre sí).
 */

interface Job {
  id: number;
  queuedAt: number;
  r: EngineRun;
  resolve: (v: EngineResult) => void;
  reject: (e: Error) => void;
}

interface PoolWorker {
  worker: Worker;
  runs: number;
  job: Job | null;
  /** Lado del hilo principal del canal de respuestas de platform.api del trabajo actual. */
  port: MessagePort | null;
  flag: Int32Array | null;
  timer: NodeJS.Timeout | null;
  /** Ya no acepta trabajos (terminado o por reciclar). */
  dead: boolean;
}

const WORKER_URL = new URL('./v8-worker.mjs', import.meta.url);
/** Espera máxima en cola antes de crear un worker extra. */
const OVERFLOW_MS = 50;
/** Tope de workers (pool + extras) por proceso. */
const MAX_WORKERS = 64;

function intEnv(name: string, def: number): number {
  const n = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isNaN(n) || n < 0 ? def : n;
}

class V8Pool {
  private readonly idle: PoolWorker[] = [];
  private readonly all = new Set<PoolWorker>();
  private readonly queue: Job[] = [];
  private nextId = 1;
  private overflowTimer: NodeJS.Timeout | null = null;

  // En modo cluster cada proceso tiene su pool: por defecto 2 hilos por proceso.
  private get size(): number { return intEnv('DF_SCRIPT_V8_POOL', inClusterWorker() ? 2 : Math.min(4, Math.max(1, availableParallelism()))); }
  private get maxRuns(): number { return Math.max(1, intEnv('DF_SCRIPT_V8_MAX_RUNS', 1000)); }

  run(r: EngineRun): Promise<EngineResult> {
    return new Promise((resolve, reject) => {
      this.queue.push({ id: this.nextId++, queuedAt: Date.now(), r, resolve, reject });
      this.pump();
    });
  }

  /**
   * Asigna los trabajos a workers libres y crea workers hasta el tamaño del pool; los demás
   * esperan en cola. Si uno espera más de OVERFLOW_MS se crea un worker extra para él: un script
   * que llama a platform.api puede disparar otro script v8js y esperarlo, y si todos los workers
   * estuvieran en esa situación la cola no avanzaría. Los workers extra se terminan al vaciarse la cola.
   */
  private pump(): void {
    while (this.queue.length) {
      let w = this.idle.pop();
      if (!w && (this.size === 0 || this.all.size < this.size)) w = this.spawn();
      if (!w) break;
      this.start(w, this.queue.shift()!);
    }
    if (this.queue.length && !this.overflowTimer) {
      this.overflowTimer = setTimeout(() => this.overflow(), OVERFLOW_MS);
      this.overflowTimer.unref();
    }
  }

  private overflow(): void {
    this.overflowTimer = null;
    const now = Date.now();
    while (this.queue.length && now - this.queue[0].queuedAt >= OVERFLOW_MS && this.all.size < MAX_WORKERS) {
      this.start(this.spawn(), this.queue.shift()!);
    }
    this.pump();
  }

  private spawn(): PoolWorker {
    const worker = new Worker(WORKER_URL, {
      resourceLimits: { maxOldGenerationSizeMb: Number(process.env.DF_SCRIPT_MEMORY_MB ?? 256) },
    });
    worker.unref();
    const w: PoolWorker = { worker, runs: 0, job: null, port: null, flag: null, timer: null, dead: false };
    this.all.add(w);
    worker.on('message', (m: Row) => this.onMessage(w, m));
    worker.on('error', (e) => this.kill(w, new PlainException(`Exception executing javascript: ${e.message}`)));
    worker.on('exit', (code) => {
      const id = w.job?.r.identifier ?? '';
      this.kill(w, new PlainException(`Script '${id}' stopped unexpectedly (exit code ${code}).`));
    });
    return w;
  }

  private start(w: PoolWorker, job: Job): void {
    const sab = new SharedArrayBuffer(4);
    const { port1, port2 } = new MessageChannel();
    const timeout = scriptTimeout();
    w.job = job;
    w.port = port1;
    w.flag = new Int32Array(sab);
    w.runs++;
    w.worker.ref();
    w.timer = setTimeout(() => {
      // El script no terminó ni con el límite de node:vm: se descarta el hilo completo.
      this.kill(w, new PlainException(`Timeout while running script '${job.r.identifier}'.`));
    }, timeout + 5000);
    const { r } = job;
    w.worker.postMessage({
      type: 'run', id: job.id, script: r.script, event: r.data, platform: r.platform, identifier: r.identifier,
      sab, port: port2, libraryPaths: libraryPaths(), timeoutMs: timeout,
    }, [port2 as never]);
  }

  private onMessage(w: PoolWorker, m: Row): void {
    const job = w.job;
    if (!job || m.id !== job.id) return;
    if (m.type === 'api') {
      const o = (m.options ?? {}) as Row;
      const port = w.port!;
      const flag = w.flag!;
      void internalRequest(job.r.ctx, String(m.method), String(m.path), m.payload, {
        parameters: (o.parameters ?? undefined) as Row | undefined,
        headers: (o.headers ?? undefined) as Record<string, string> | undefined,
      }).then((res) => {
        if (w.job !== job) return;
        port.postMessage(JSON.parse(JSON.stringify(scriptResponse(res))));
        Atomics.store(flag, 0, 1);
        Atomics.notify(flag, 0);
      });
    } else if (m.type === 'done') {
      this.release(w);
      job.resolve({ result: m.result, output: (m.output as string[]) ?? [], store: m.store as Row });
    }
  }

  /** Deja el worker libre para el siguiente script, o lo recicla si ya corrió demasiados. */
  private release(w: PoolWorker): void {
    if (w.timer) clearTimeout(w.timer);
    w.port?.close();
    w.job = null; w.port = null; w.flag = null; w.timer = null;
    w.worker.unref();
    // Con DF_SCRIPT_V8_POOL=0 no se guarda ningún worker (un hilo nuevo por script, como antes).
    if (w.runs >= this.maxRuns || (!this.queue.length && this.idle.length >= this.size) || this.size === 0) {
      w.dead = true;
      this.all.delete(w);
      void w.worker.terminate();
    } else if (this.queue.length) {
      this.start(w, this.queue.shift()!);
    } else {
      this.idle.push(w);
    }
    this.pump();
  }

  /** Saca el worker del pool, falla su trabajo (si tenía) y lo termina. */
  private kill(w: PoolWorker, err: Error): void {
    if (w.dead) return;
    w.dead = true;
    if (w.timer) clearTimeout(w.timer);
    w.port?.close();
    const job = w.job;
    w.job = null;
    this.all.delete(w);
    const i = this.idle.indexOf(w);
    if (i >= 0) this.idle.splice(i, 1);
    void w.worker.terminate();
    if (job) job.reject(err);
    this.pump();
  }

  /** Termina todos los workers (pruebas y apagado). */
  async close(): Promise<void> {
    const ws = [...this.all];
    for (const w of ws) this.kill(w, new PlainException('Script engine stopped.'));
    await Promise.all(ws.map((w) => w.worker.terminate()));
  }

  stats(): { workers: number; idle: number; queued: number } {
    return { workers: this.all.size, idle: this.idle.length, queued: this.queue.length };
  }
}

export const v8Pool = new V8Pool();

export const v8Engine: Engine = {
  run(r: EngineRun): Promise<EngineResult> {
    return v8Pool.run(r);
  },
};
