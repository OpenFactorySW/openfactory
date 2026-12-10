import type { Platform } from '@openfactory/core';
import { aiServiceType } from './service.ts';

export * from './providers.ts';
export * from './service.ts';

/** Registra el tipo de servicio de IA ("ai"). */
export function registerAi(platform: Platform): void {
  platform.services.addType(aiServiceType());
}
