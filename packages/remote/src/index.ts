import type { Platform } from '@openfactory/core';
import { rwsServiceType } from './rws.ts';
import { purgeSoapClient, soapServiceType } from './soap.ts';

export * from './rws.ts';
export * from './soap.ts';

/** Registra los servicios remotos: HTTP (rws) y SOAP. */
export function registerRemote(platform: Platform): void {
  platform.services.addType(rwsServiceType());
  platform.services.addType(soapServiceType());
  platform.services.onPurge((name) => purgeSoapClient(name));
}
