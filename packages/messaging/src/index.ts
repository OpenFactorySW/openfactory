import type { Platform } from '@openfactory/core';
import { BROKER_TYPES } from './brokers.ts';
import { brokerServiceType, purgeClients } from './service.ts';
import { webhookServiceType } from './webhook.ts';

export * from './types.ts';
export * from './brokers.ts';
export * from './service.ts';
export * from './webhook.ts';
export { startMessageListeners, listenerStatus, reconcile } from './listeners.ts';

export const MESSAGING_TYPES = [...BROKER_TYPES, 'webhook'];

/** Registra Kafka, RabbitMQ, NATS, Redis Streams, SQS, SNS y los webhooks entrantes. */
export function registerMessaging(platform: Platform): void {
  for (const t of BROKER_TYPES) platform.services.addType(brokerServiceType(t));
  platform.services.addType(webhookServiceType());
  platform.services.onPurge((name) => purgeClients(name));
}
