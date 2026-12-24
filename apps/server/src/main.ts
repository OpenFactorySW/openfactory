import { Platform, createHttpServer, flushServiceCacheOnPurge, getConfig, initLogger, loadEnv, logger } from '@openfactory/core';
import { migrate, seed } from '@openfactory/core/migrations';
import { registerSystem, startScheduler } from '@openfactory/system';
import { closeSqlDb, registerSqlDb } from '@openfactory/sqldb';
import { registerScripting } from '@openfactory/script';
import { registerFiles, registerStorageRoutes } from '@openfactory/file';
import { registerEmail } from '@openfactory/email';
import { registerCache } from '@openfactory/cache';
import { registerRemote } from '@openfactory/remote';
import { registerAi } from '@openfactory/ai';
import { registerOAuth } from '@openfactory/oauth';
import { registerNoSql } from '@openfactory/nosql';
import { registerLdap } from '@openfactory/ldap';
import { registerMessaging, startMessageListeners } from '@openfactory/messaging';
import { registerApis } from '@openfactory/apis';
import { registerPackages } from '@openfactory/package';
import { registerSetupRoutes } from './setup.ts';
import { registerStatic } from './static.ts';
import { StartupConfigError, beginStartup, beginWorker, explain, startupFailed, startupLog, startupReady, startupStage, currentStage } from './startup-log.ts';
import { isClusterLeader, isClusterWorker, notifyWorkerReady, onWorkerStop, runPrimary, shouldRunPrimary } from './cluster.ts';

/** Arranque del servidor: config, BD (migración + semilla), servicios y HTTP. */
async function main(): Promise<void> {
  loadEnv();
  // Modo cluster (OF_CLUSTER_WORKERS): este proceso solo coordina a los workers.
  if (shouldRunPrimary()) return runPrimary();
  const worker = isClusterWorker();
  if (worker) beginWorker();
  else beginStartup({
    node: process.version,
    port: process.env.PORT ?? 8080,
    host: process.env.HOST ?? '0.0.0.0',
    db: process.env.DB_CONNECTION ?? 'sqlite',
    dir: process.cwd(),
  });
  startupStage('configuration');
  initLogger({ captureConsole: true });
  const config = getConfig();
  if (!config.appKey) throw new StartupConfigError('APP_KEY is missing in .env. Generate it with: pnpm cli key:generate (or bin/openfactory setup).');
  startupStage('system database connection');
  const platform = new Platform(config);
  if ((process.env.AUTO_MIGRATE ?? 'true') !== 'false') {
    startupStage('migrations and seed data');
    const ran = await migrate(platform.db);
    if (ran.length) console.log(`Migraciones aplicadas: ${ran.join(', ')}`);
    const seeded = await seed(platform.db);
    if (seeded.length) console.log(`Datos iniciales: ${seeded.join(', ')}`);
  }
  startupStage('service registration');
  registerSystem(platform);
  flushServiceCacheOnPurge(platform);
  registerSqlDb(platform);
  registerFiles(platform);
  registerEmail(platform);
  registerCache(platform);
  registerRemote(platform);
  registerAi(platform);
  registerOAuth(platform);
  registerNoSql(platform);
  registerLdap(platform);
  registerMessaging(platform);
  registerApis(platform);
  registerPackages();
  registerScripting(platform);
  startupStage('HTTP server');
  const app = await createHttpServer(platform, { logger: process.env.LOG_HTTP === 'true', publicBaseUrl: process.env.APP_URL || undefined });
  registerSetupRoutes(app, platform);
  const serveStatic = registerStatic(app);
  // Rutas públicas de los servicios de archivos (/{servicio}/{ruta}); lo demás, archivos estáticos.
  registerStorageRoutes(app, platform, serveStatic);
  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.HOST ?? '0.0.0.0';
  startupStage(`open port ${port}`);
  await app.listen({ port, host });
  platform.localUrl = `http://${host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host}:${port}`;
  startupStage('scheduler and messaging listeners');
  // En modo cluster el planificador y los oyentes corren solo en el worker líder.
  const scheduler = startScheduler(platform);
  // Suscripciones de Kafka, RabbitMQ, NATS, Redis Streams y SQS que disparan scripts.
  const stopListeners = isClusterLeader() ? startMessageListeners(platform) : async () => undefined;
  console.log(`OpenFactory escuchando en http://${host === '0.0.0.0' ? 'localhost' : host}:${port}  (admin: /admin/, anterior: /dreamfactory)`);
  logger().always('notice', `OpenFactory ${config.version} iniciado en el puerto ${port} (log: nivel ${process.env.APP_LOG_LEVEL || 'warning'})`);
  if (worker) notifyWorkerReady();
  else startupReady(`OpenFactory ${config.version} is running at http://${host}:${port}`);
  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    // Los workers se detienen en silencio: el proceso principal escribe el evento.
    if (!worker) startupLog('INFO', `Stopping (signal ${signal})...`);
    try {
      scheduler.stop(); await stopListeners(); await logger().close(); await app.close(); await closeSqlDb(); await platform.close();
      if (!worker) startupLog('INFO', 'Stopped gracefully.');
      process.exit(0);
    } catch (e) {
      startupLog('ERROR', `Error while stopping: ${explain(e)}`);
      process.exit(1);
    }
  };
  process.on('SIGINT', () => void stop('SIGINT'));
  process.on('SIGTERM', () => void stop('SIGTERM'));
  onWorkerStop((reason) => void stop(reason));
}

main().catch((e) => {
  if (isClusterWorker()) startupLog('ERROR', `Cluster worker failed to start. Stage: ${currentStage()}. Cause: ${explain(e)}`);
  else startupFailed(e);
  process.exitCode = 1;
  // Da tiempo a que el log de la aplicación se escriba y sale aunque queden conexiones abiertas.
  setTimeout(() => process.exit(1), 200);
});
