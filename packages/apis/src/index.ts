import type { Platform } from '@openfactory/core';
import { graphqlServiceType, purgeGraphqlSchemas } from './graphql.ts';
import { grpcServiceType, purgeGrpcClients } from './grpc.ts';
import { mcpServiceType } from './mcp.ts';

export * from './graphql.ts';
export * from './grpc.ts';
export * from './mcp.ts';

/** Registra GraphQL, gRPC y el servidor MCP. */
export function registerApis(platform: Platform): void {
  platform.services.addType(graphqlServiceType());
  platform.services.addType(grpcServiceType());
  platform.services.addType(mcpServiceType());
  platform.services.onPurge((name) => { purgeGraphqlSchemas(name); purgeGrpcClients(name); });
}
