import type { Platform } from '@openfactory/core';
import { catalog, pendingType } from './catalog.ts';
import { systemServiceType } from './system-service.ts';
import { userServiceType } from './user-service.ts';
import { apiDocsServiceType } from './api-docs.ts';

export * from './models.ts';
export * from './resource.ts';
export * from './catalog.ts';
export * from './config-table.ts';
export * from './system-service.ts';
export * from './user-service.ts';
export * from './api-docs.ts';
export * from './email.ts';
export * from './resources/session.ts';
export * from './resources/users.ts';
export * from './resources/misc.ts';
export * from './resources/scripts.ts';
export * from './scheduler.ts';

/**
 * Registra el servicio system y, para el resto del catálogo de DreamFactory,
 * tipos pendientes que responden 501 hasta que se implementen en fases siguientes.
 */
export function registerSystem(platform: Platform): void {
  for (const e of catalog()) if (!platform.services.getServiceType(e.name)) platform.services.addType(pendingType(e));
  platform.services.addType(systemServiceType);
  platform.services.addType(userServiceType);
  platform.services.addType(apiDocsServiceType);
}
