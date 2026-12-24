import type { Row } from '@openfactory/core';
import { LISTEN_FIELDS, ON_ERROR, validateListen, type ConfigSpec } from './config.ts';
import type { BrokerClient } from './types.ts';
import { kafkaClient, validateKafka } from './drivers/kafka.ts';
import { rabbitClient, validateRabbit } from './drivers/rabbitmq.ts';
import { natsClient, validateNats } from './drivers/nats.ts';
import { redisStreamsClient, validateRedis } from './drivers/redis.ts';
import { snsClient, sqsClient, validateAws } from './drivers/aws.ts';

/** Tipos de servicio de mensajería: configuración, cliente y qué recursos ofrece cada uno. */
export interface BrokerType {
  name: string;
  spec: ConfigSpec;
  /** Nombre del destino en los mensajes de error y en la documentación ("topic", "queue"...). */
  topicWord: string;
  create(cfg: Row, serviceName: string): BrokerClient;
  canConsume: boolean;
  canListen: boolean;
  canRequest: boolean;
  canListTopics: boolean;
}

const listen = (fields: string[], v: (c: Row) => void, extra: Partial<ConfigSpec> = {}): ConfigSpec => ({
  fields: [...fields, ...LISTEN_FIELDS],
  lists: ['subscriptions', ...(extra.lists ?? [])],
  integers: ['app_id', ...(extra.integers ?? [])],
  booleans: extra.booleans,
  secrets: extra.secrets,
  defaults: { on_error: ON_ERROR[0], ...(extra.defaults ?? {}) },
  validate(c) { v(c); validateListen(c); },
});

export const BROKERS: Record<string, BrokerType> = {
  kafka: {
    name: 'kafka', topicWord: 'topic', canConsume: false, canListen: true, canRequest: false, canListTopics: true,
    spec: listen(['brokers', 'client_id', 'ssl', 'sasl_mechanism', 'username', 'password', 'default_topic', 'consumer_group', 'from_beginning'], validateKafka,
      { lists: ['brokers'], booleans: ['ssl', 'from_beginning'], secrets: ['password'] }),
    create: kafkaClient,
  },
  rabbitmq: {
    name: 'rabbitmq', topicWord: 'queue', canConsume: true, canListen: true, canRequest: false, canListTopics: false,
    spec: listen(['url', 'username', 'password', 'default_topic', 'default_exchange', 'declare_queues', 'prefetch'], validateRabbit,
      { booleans: ['declare_queues'], integers: ['prefetch'], secrets: ['password'], defaults: { url: 'amqp://localhost:5672', declare_queues: true, prefetch: 10 } }),
    create: rabbitClient,
  },
  nats: {
    name: 'nats', topicWord: 'subject', canConsume: false, canListen: true, canRequest: true, canListTopics: false,
    spec: listen(['servers', 'token', 'username', 'password', 'jetstream', 'queue_group', 'default_topic', 'request_timeout'], validateNats,
      { lists: ['servers'], booleans: ['jetstream'], integers: ['request_timeout'], secrets: ['token', 'password'], defaults: { request_timeout: 5 } }),
    create: natsClient,
  },
  redis_streams: {
    name: 'redis_streams', topicWord: 'stream', canConsume: true, canListen: true, canRequest: false, canListTopics: true,
    spec: listen(['host', 'port', 'username', 'password', 'database_index', 'tls', 'default_topic', 'consumer_group', 'max_length', 'from_beginning'], validateRedis,
      { booleans: ['tls', 'from_beginning'], integers: ['port', 'database_index', 'max_length'], secrets: ['password'], defaults: { host: '127.0.0.1', port: 6379, database_index: 0 } }),
    create: redisStreamsClient,
  },
  aws_sqs: {
    name: 'aws_sqs', topicWord: 'queue', canConsume: true, canListen: true, canRequest: false, canListTopics: true,
    spec: listen(['region', 'key', 'secret', 'endpoint', 'default_topic', 'wait_time', 'visibility_timeout'], validateAws,
      { integers: ['wait_time', 'visibility_timeout'], secrets: ['secret'], defaults: { region: 'us-east-1', wait_time: 20 } }),
    create: (cfg) => sqsClient(cfg),
  },
  aws_sns: {
    name: 'aws_sns', topicWord: 'topic', canConsume: false, canListen: false, canRequest: false, canListTopics: true,
    spec: { fields: ['region', 'key', 'secret', 'endpoint', 'default_topic'], secrets: ['secret'], defaults: { region: 'us-east-1' }, validate: validateAws },
    create: (cfg) => snsClient(cfg),
  },
};

export const BROKER_TYPES = Object.keys(BROKERS);
