import type { Platform } from '@openfactory/core';
import { MONGO_TYPE, purgeMongo } from './mongodb/index.ts';
import { GRIDFS_TYPE } from './mongodb/gridfs.ts';
import { COUCH_TYPE } from './couchdb/index.ts';
import { DYNAMODB_TYPE } from './dynamodb/index.ts';
import { AZURE_TABLE_TYPE } from './azure/table.ts';
import { DOCUMENTDB_TYPE } from './azure/documentdb.ts';
import { CASSANDRA_TYPE } from './cassandra/index.ts';
import { COUCHBASE_TYPE } from './couchbase/index.ts';

export * from './base/util.ts';
export * from './base/service.ts';
export * from './base/table.ts';
export { GRIDFS_TYPE, GridFsStore } from './mongodb/gridfs.ts';
export { DYNAMODB_TYPE, DynamoDbService, DynamoTable, DynamoFilter } from './dynamodb/index.ts';
export { COUCH_TYPE, CouchClient, CouchDbService, CouchTable } from './couchdb/index.ts';
export { AZURE_TABLE_TYPE, AzureTableService, AzureTable, azureFilter } from './azure/table.ts';
export { CASSANDRA_TYPE, CassandraService, CassandraTable, cassandraSimpleType, purgeCassandra } from './cassandra/index.ts';
export { COUCHBASE_TYPE, CouchbaseService, CouchbaseTable, purgeCouchbase } from './couchbase/index.ts';
export { DOCUMENTDB_TYPE, DocumentDbService, DocumentDbTable } from './azure/documentdb.ts';
export { MONGO_TYPE, MongoDbService, MongoTable, purgeMongo } from './mongodb/index.ts';

/** Registra los conectores NoSQL (df-mongodb, df-couchdb, df-aws, df-azure, df-cassandra, df-couchbase). */
export function registerNoSql(platform: Platform): void {
  platform.services.addType(MONGO_TYPE);
  platform.services.addType(GRIDFS_TYPE);
  platform.services.addType(COUCH_TYPE);
  platform.services.addType(DYNAMODB_TYPE);
  platform.services.addType(AZURE_TABLE_TYPE);
  platform.services.addType(DOCUMENTDB_TYPE);
  platform.services.addType(CASSANDRA_TYPE);
  platform.services.addType(COUCHBASE_TYPE);
  platform.services.onPurge((name) => purgeMongo(name));
}
