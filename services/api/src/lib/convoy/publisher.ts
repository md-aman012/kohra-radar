/**
 * API Gateway Management API publisher adapter for WebSocket push messages.
 * Reuses one client per endpoint (https://{domainName}/{stage}) across invocations.
 */

import {
  ApiGatewayManagementApiClient,
  PostToConnectionCommand,
} from "@aws-sdk/client-apigatewaymanagementapi";

export type PostResult = "sent" | "gone";

export interface WsPublisher {
  post(endpoint: string, connectionId: string, payload: unknown): Promise<PostResult>;
}

export function buildWsCallbackEndpoint(domainName: string, stage: string): string {
  return `https://${domainName}/${stage}`;
}

function isGoneError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const err = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return err.name === "GoneException" || err.$metadata?.httpStatusCode === 410;
}

export class ApiGatewayWsPublisher implements WsPublisher {
  private readonly clients = new Map<string, ApiGatewayManagementApiClient>();
  private readonly encoder = new TextEncoder();

  private getClient(endpoint: string): ApiGatewayManagementApiClient {
    let client = this.clients.get(endpoint);
    if (client === undefined) {
      client = new ApiGatewayManagementApiClient({ endpoint });
      this.clients.set(endpoint, client);
    }
    return client;
  }

  async post(endpoint: string, connectionId: string, payload: unknown): Promise<PostResult> {
    const client = this.getClient(endpoint);
    const data = this.encoder.encode(JSON.stringify(payload));
    try {
      await client.send(
        new PostToConnectionCommand({
          ConnectionId: connectionId,
          Data: data,
        }),
      );
      return "sent";
    } catch (error) {
      if (isGoneError(error)) {
        return "gone";
      }
      throw error;
    }
  }
}
