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
import { registerPackages } from '@openfactory/package';
import { registerSetupRoutes } from './setup.ts';
import { registerStatic } from './static.ts';

/** Arranque del servidor: config, BD (migración + semilla), servicios y HTTP. */
async function main(): Promise<void> {
  loadEnv();
  initLogger({ captureConsole: true });
  const config = getConfig();
  if (!config.appKey) {
    console.error('Falta APP_KEY. Genérala con: pnpm cli key:generate');
    process.exit(1);
  }
  const platform = new Platform(config);
  if ((process.env.AUTO_MIGRATE ?? 'true') !== 'false') {
    const ran = await migrate(platform.db);
    if (ran.length) console.log(`Migraciones aplicadas: ${ran.join(', ')}`);
    const seeded = await seed(platform.db);
    if (seeded.length) console.log(`Datos iniciales: ${seeded.join(', ')}`);
  }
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
  registerPackages();
  registerScripting(platform);
  const app = await createHttpServer(platform, { logger: process.env.LOG_HTTP === 'true', publicBaseUrl: process.env.APP_URL || undefined });
  registerSetupRoutes(app, platform);
  const serveStatic = registerStatic(app);
  // Rutas públicas de los servicios de archivos (/{servicio}/{ruta}); lo demás, archivos estáticos.
  registerStorageRoutes(app, platform, serveStatic);
  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.HOST ?? '0.0.0.0';
  await app.listen({ port, host });
  platform.localUrl = `http://${host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host}:${port}`;
  const scheduler = startScheduler(platform);
  console.log(`OpenFactory escuchando en http://${host === '0.0.0.0' ? 'localhost' : host}:${port}  (admin: /admin/, anterior: /dreamfactory)`);
  logger().always('notice', `OpenFactory ${config.version} iniciado en el puerto ${port} (log: nivel ${process.env.APP_LOG_LEVEL || 'warning'})`);
  const stop = async () => { scheduler.stop(); await logger().close(); await app.close(); await closeSqlDb(); await platform.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e) => { console.error(e); process.exit(1); });
