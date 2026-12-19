/** In-memory fakes for Convoy Guard backend unit tests. */

import type { HazardRecord } from "@kohra/core";
import type { PostResult, WsPublisher } from "../src/lib/convoy/publisher.js";
import type {
  ConvoyRepository,
  StoredConnection,
  StoredConvoyEvent,
  StoredVehicle,
} from "../src/lib/convoy/repository.js";
import type { WebSocketEvent } from "../src/lib/convoy/validation.js";

export class InMemoryConvoyRepository implements ConvoyRepository {
  connections = new Map<string, StoredConnection>();
  vehicles = new Map<string, StoredVehicle>();
  hazards = new Map<string, HazardRecord>();
  events = new Map<string, StoredConvoyEvent>();

  async putConnection(conn: StoredConnection): Promise<void> {
    this.connections.set(conn.connectionId, { ...conn });
  }

  async getConnection(connectionId: string): Promise<StoredConnection | null> {
    const c = this.connections.get(connectionId);
    return c ? { ...c } : null;
  }

  async updateConnectionRate(input: {
    connectionId: string;
    vehicleId: string;
    rateWindowStartMs: number;
    rateCount: number;
    expiresAt: number;
  }): Promise<void> {
    const existing = this.connections.get(input.connectionId);
    this.connections.set(input.connectionId, {
      connectionId: input.connectionId,
      vehicleId: input.vehicleId,
      connectedAtMs: existing?.connectedAtMs ?? input.rateWindowStartMs,
      rateWindowStartMs: input.rateWindowStartMs,
      rateCount: input.rateCount,
      expiresAt: input.expiresAt,
    });
  }

  async deleteConnection(connectionId: string): Promise<void> {
    this.connections.delete(connectionId);
  }

  async putVehicle(vehicle: StoredVehicle): Promise<void> {
    this.vehicles.set(vehicle.vehicleId, {
      ...vehicle,
      brakeState: {
        ...vehicle.brakeState,
        samples: vehicle.brakeState.samples.map((s) => ({ ...s })),
      },
    });
  }

  async getVehicle(vehicleId: string): Promise<StoredVehicle | null> {
    const v = this.vehicles.get(vehicleId);
    return v
      ? {
          ...v,
          brakeState: {
            ...v.brakeState,
            samples: v.brakeState.samples.map((s) => ({ ...s })),
          },
        }
      : null;
  }

  async listVehicles(): Promise<StoredVehicle[]> {
    return [...this.vehicles.values()];
  }

  async deleteVehicle(vehicleId: string): Promise<void> {
    this.vehicles.delete(vehicleId);
  }

  async putHazard(hazard: HazardRecord): Promise<void> {
    this.hazards.set(hazard.id, { ...hazard });
  }

  async listActiveHazards(nowEpochSeconds: number): Promise<HazardRecord[]> {
    return [...this.hazards.values()].filter((h) => h.expiresAt > nowEpochSeconds);
  }

  async putEvent(event: StoredConvoyEvent): Promise<void> {
    this.events.set(event.id, { ...event });
  }
}

export interface RecordedPost {
  endpoint: string;
  connectionId: string;
  payload: Record<string, unknown>;
}

export class FakeWsPublisher implements WsPublisher {
  posts: RecordedPost[] = [];
  goneConnections = new Set<string>();

  async post(endpoint: string, connectionId: string, payload: unknown): Promise<PostResult> {
    if (this.goneConnections.has(connectionId)) {
      return "gone";
    }
    this.posts.push({
      endpoint,
      connectionId,
      payload: payload as Record<string, unknown>,
    });
    return "sent";
  }

  clear(): void {
    this.posts = [];
  }

  postsFor(connectionId: string): RecordedPost[] {
    return this.posts.filter((p) => p.connectionId === connectionId);
  }
}

export function makeWsEvent(
  connectionId: string,
  body?: Record<string, unknown> | string,
): WebSocketEvent {
  return {
    requestContext: {
      connectionId,
      domainName: "example.execute-api.ap-south-1.amazonaws.com",
      stage: "prod",
    },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  };
}
