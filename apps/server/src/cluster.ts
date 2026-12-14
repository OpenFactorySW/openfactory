import cluster, { type Worker } from 'node:cluster';
import { availableParallelism } from 'node:os';
import { createDb, getConfig, relayClusterBus } from '@openfactory/core';
import { migrate, seed } from '@openfactory/core/migrations';
import { StartupConfigError, beginStartup, explain, startupFailed, startupLog, startupReady, startupStage } from './startup-log.ts';

/**
 * Modo cluster opcional: un proceso principal y varios workers que comparten el puerto
 * (node:cluster). Se activa con OF_CLUSTER_WORKERS en .env (número de procesos, o "auto"
 * para uno por núcleo); sin la variable, o con 0 o 1, todo corre en un solo proceso como antes.
 *
 * El proceso principal no atiende peticiones: aplica migraciones y datos iniciales una vez,
 * arranca los workers, reenvía los avisos entre ellos (ver core/cluster.ts), reemplaza los que
 * se caen y los detiene en orden. Su PID es el que ven bin/openfactory y los servicios
 * systemd, launchd y Windows, así que esos scripts funcionan igual.
 *
 * Qué se comparte entre procesos:
 * - Caché y lista negra de JWT: CACHE_DRIVER=redis (recomendado), memcached o file; con el
 *   valor por defecto (array) se usa la tabla of_cache de la BD de sistema.
 * - Planificador (system/scheduler) y oyentes de mensajería: corren solo en el worker líder;
 *   si se cae, el que lo reemplaza toma el rol.
 * - Cambios en servicios, scripts, esquemas e intentos de login: avisos entre procesos.
 */

/** Procesos pedidos en OF_CLUSTER_WORKERS; 0 = modo cluster apagado. */
export function clusterSize(env: NodeJS.ProcessEnv = process.env): number {
  const v = (env.OF_CLUSTER_WORKERS ?? '').trim().toLowerCase();
  if (!v || v === 'false' || v === 'off' || v === 'no') return 0;
  if (v === 'auto' || v === 'true' || v === 'on') return Math.max(2, availableParallelism());
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n) || n < 0) throw new StartupConfigError(`OF_CLUSTER_WORKERS must be a number of processes or "auto" (got "${env.OF_CLUSTER_WORKERS}").`);
  return n >= 2 ? Math.min(n, 64) : 0;
}

/** true si este proceso debe hacer de principal del cluster. */
export function shouldRunPrimary(): boolean {
  return cluster.isPrimary && clusterSize() > 0;
}

const MAX_RESTARTS = 5;
const RESTART_WINDOW_MS = 60_000;
const STOP_TIMEOUT_MS = 15_000;

export async function runPrimary(): Promise<void> {
  const size = clusterSize();
  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.HOST ?? '0.0.0.0';
  beginStartup({
    node: process.version, port, host, db: process.env.DB_CONNECTION ?? 'sqlite', dir: process.cwd(), cluster: `${size} workers`,
  });
  startupStage('configuration');
  const config = getConfig();
  if (!config.appKey) throw new StartupConfigError('APP_KEY is missing in .env. Generate it with: pnpm cli key:generate (or bin/openfactory setup).');
  const cacheDriver = (process.env.CACHE_DRIVER || 'array').toLowerCase();
  if (cacheDriver === 'array' || cacheDriver === 'memory') {
    startupLog('INFO', 'Cluster mode: CACHE_DRIVER=array is per process, so the shared cache and JWT blacklist use the system database (table of_cache). Set CACHE_DRIVER=redis for better performance.');
  }

  // Migraciones y datos iniciales una sola vez, antes de arrancar los workers.
  startupStage('system database connection');
  const db = createDb(config.db);
  try {
    if (config.db.client === 'sqlite' && config.db.database !== ':memory:') {
      // Varios procesos sobre el mismo archivo: WAL deja leer mientras otro escribe.
      await db.raw('PRAGMA journal_mode = WAL');
    }
    if ((process.env.AUTO_MIGRATE ?? 'true') !== 'false') {
      startupStage('migrations and seed data');
      const ran = await migrate(db);
      if (ran.length) console.log(`Migrations applied: ${ran.join(', ')}`);
      const seeded = await seed(db);
      if (seeded.length) console.log(`Seed data: ${seeded.join(', ')}`);
    }
  } finally {
    await db.destroy();
  }

  startupStage(`start ${size} cluster workers`);
  relayClusterBus();
  const schedulerWanted = (process.env.OF_SCHEDULER_ENABLED ?? 'true') !== 'false';
  let leader: Worker | null = null;
  let stopping = false;
  let ready = false;
  const restarts: number[] = [];
  const readyWorkers = new Set<number>();

  const fork = (asLeader: boolean): Worker => {
    const w = cluster.fork({
      OF_CLUSTER_WORKER: '1',
      OF_CLUSTER_LEADER: asLeader ? '1' : '0',
      AUTO_MIGRATE: 'false',
      OF_SCHEDULER_ENABLED: asLeader && schedulerWanted ? 'true' : 'false',
    });
    if (asLeader) leader = w;
    w.on('message', (m: { __of?: string }) => {
      if (m?.__of !== 'ready') return;
      readyWorkers.add(w.id);
      if (!ready && readyWorkers.size >= size) {
        ready = true;
        startupReady(`OpenFactory ${config.version} is running at http://${host}:${port} (cluster mode, ${size} workers)`);
      }
    });
    return w;
  };

  let shuttingDown = false;
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) {
    // SIGBREAK: Ctrl+Break y cierre de la consola en Windows.
    process.on(sig, () => { void shutdown(0, sig); });
  }

  await new Promise<void>((resolve, reject) => {
    cluster.on('exit', (w, code, signal) => {
      readyWorkers.delete(w.id);
      const wasLeader = w === leader;
      if (wasLeader) leader = null;
      if (stopping) return;
      const how = signal ? `signal ${signal}` : `code ${code}`;
      if (!ready) {
        // Un worker que no llega a arrancar: el mismo error se repetiría en todos.
        stopping = true;
        for (const other of Object.values(cluster.workers ?? {})) other?.process.kill();
        reject(new StartupConfigError(`a cluster worker exited with ${how} before it was ready. See the worker error above in this log.`));
        return;
      }
      if (code === 0 && !signal) {
        // Salida ordenada: casi siempre es un Ctrl+C o una detención que llegó a todo el grupo
        // de procesos antes que al principal. Se espera un momento antes de reemplazarlo.
        setTimeout(() => { if (!stopping) { startupLog('WARN', `Cluster worker PID ${w.process.pid} stopped on its own; starting a replacement.`); fork(wasLeader); } }, 2000);
        return;
      }
      const now = Date.now();
      restarts.push(now);
      while (restarts.length && now - restarts[0] > RESTART_WINDOW_MS) restarts.shift();
      if (restarts.length > MAX_RESTARTS) {
        startupLog('ERROR', `Crashed: cluster workers exited ${restarts.length} times in ${RESTART_WINDOW_MS / 1000} s (last: worker PID ${w.process.pid}, ${how}). Stopping all workers.`);
        void shutdown(1);
        return;
      }
      startupLog('WARN', `Cluster worker PID ${w.process.pid} exited (${how}); starting a replacement${wasLeader ? ' (scheduler leader)' : ''}.`);
      fork(wasLeader);
    });
    for (let i = 0; i < size; i++) fork(i === 0);
    const check = setInterval(() => { if (ready) { clearInterval(check); resolve(); } }, 50);
  });

  async function shutdown(exitCode: number, signal?: string): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    stopping = true;
    if (signal) startupLog('INFO', `Stopping (signal ${signal})...`);
    const workers = Object.values(cluster.workers ?? {}).filter((w): w is Worker => !!w);
    const exits = workers.map((w) => new Promise<void>((r) => { if (w.isDead()) r(); else w.once('exit', () => r()); }));
    // Aviso por IPC (funciona igual en Windows, donde no hay SIGTERM entre procesos).
    for (const w of workers) { try { w.send({ __of: 'stop' }); } catch { w.process.kill(); } }
    const timer = setTimeout(() => { for (const w of workers) if (!w.isDead()) w.process.kill('SIGKILL'); }, STOP_TIMEOUT_MS);
    await Promise.all(exits);
    clearTimeout(timer);
    if (exitCode === 0) startupLog('INFO', 'Stopped gracefully.');
    process.exit(exitCode);
  }

}

/** Avisa al proceso principal que este worker ya escucha el puerto. */
export function notifyWorkerReady(): void {
  if (cluster.isWorker && process.send) process.send({ __of: 'ready' });
}

/** Detiene el worker cuando lo pide el principal o cuando el principal desaparece. */
export function onWorkerStop(stop: (reason: string) => void): void {
  if (!cluster.isWorker) return;
  process.on('message', (m: { __of?: string }) => { if (m?.__of === 'stop') stop('cluster stop'); });
  process.on('disconnect', () => stop('cluster primary exited'));
}

export function isClusterWorker(): boolean { return cluster.isWorker && process.env.OF_CLUSTER_WORKER === '1'; }
export function isClusterLeader(): boolean { return !isClusterWorker() || process.env.OF_CLUSTER_LEADER === '1'; }

export { explain, startupFailed };
