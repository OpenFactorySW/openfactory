import type { Platform } from '@openfactory/core';
import { registerEventScripts } from './handler.ts';
import { SCRIPT_SERVICE_TYPES, purgeScriptCache, scriptServiceType } from './service.ts';

export * from './runner.ts';
export * from './handler.ts';
export * from './service.ts';
export * from './engines/common.ts';

/** Registra los servicios de script y la ejecución de scripts de eventos. Llamar después de registerSystem. */
export function registerScripting(platform: Platform): void {
  for (const t of SCRIPT_SERVICE_TYPES) platform.services.addType(scriptServiceType(t));
  platform.services.onPurge((name) => purgeScriptCache(name));
  registerEventScripts(platform);
}
