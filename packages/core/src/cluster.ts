import cluster from 'node:cluster';

/**
 * Modo cluster (OF_CLUSTER_WORKERS): varios procesos atienden el mismo puerto.
 *
 * Lo que vive en memoria de cada proceso y debe enterarse de cambios hechos en otro
 * (servicios editados, scripts de eventos, esquemas SQL, intentos fallidos de login)
 * se avisa con mensajes entre procesos: un worker publica, el proceso principal lo
 * reenvía a los demás workers y cada uno aplica el cambio solo en su memoria.
 * Fuera del modo cluster publicar no hace nada.
 */

type Handler = (payload: unknown) => void;
const handlers = new Map<string, Handler[]>();
let wired = false;

interface BusMessage { __of: 'bus'; topic: string; payload: unknown }

function isBus(m: unknown): m is BusMessage {
  return !!m && typeof m === 'object' && (m as BusMessage).__of === 'bus' && typeof (m as BusMessage).topic === 'string';
}

/** true en un worker del modo cluster de OpenFactory. */
export function inClusterWorker(): boolean {
  return cluster.isWorker && process.env.OF_CLUSTER_WORKER === '1';
}

/** Avisa a los demás workers (no a este). */
export function clusterPublish(topic: string, payload: unknown = null): void {
  if (!inClusterWorker() || !process.send || !process.connected) return;
  try { process.send({ __of: 'bus', topic, payload } satisfies BusMessage); } catch { /* el proceso principal se está cerrando */ }
}

/** Escucha los avisos de otros workers sobre un tema. */
export function clusterSubscribe(topic: string, fn: Handler): void {
  const list = handlers.get(topic) ?? [];
  list.push(fn);
  handlers.set(topic, list);
  if (wired || !inClusterWorker()) return;
  wired = true;
  process.on('message', (m: unknown) => {
    if (!isBus(m)) return;
    for (const h of handlers.get(m.topic) ?? []) {
      try { h(m.payload); } catch { /* un suscriptor con error no afecta a los demás */ }
    }
  });
}

/** Proceso principal: reenvía cada aviso de un worker a todos los demás. */
export function relayClusterBus(): void {
  cluster.on('message', (from, m: unknown) => {
    if (!isBus(m)) return;
    for (const w of Object.values(cluster.workers ?? {})) {
      if (w && w !== from && w.isConnected()) {
        try { w.send(m); } catch { /* worker saliendo */ }
      }
    }
  });
}
