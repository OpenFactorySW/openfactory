export * from './enums.ts';
export * from './errors.ts';
export * from './config.ts';
export * from './db.ts';
export * from './crypto.ts';
export * from './cache.ts';
export * from './jwt.ts';
export * from './request.ts';
export * from './events.ts';
export * from './filter.ts';
export * from './session.ts';
export * from './model.ts';
export * from './service.ts';
export * from './service-manager.ts';
export * from './platform.ts';
export * from './auth.ts';
export * from './http.ts';
export * from './formats.ts';
export * from './logger.ts';
export { SYSTEM_SCHEMA } from './schema-meta.ts';
export { SCHEDULER_SCHEMA } from './schema-meta-scheduler.ts';
export type { Knex } from 'knex';
export type { FastifyInstance } from 'fastify';
export { default as knex } from 'knex';

import { createRequire } from 'node:module';
/** require resuelto desde @openfactory/core: da acceso a las clases internas de knex (Client, QueryCompiler) para clientes propios. */
export const knexRequire = createRequire(import.meta.url);
export * from './service-cache.ts';
