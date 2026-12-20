/**
 * DynamoDB repository boundary for Convoy Guard tables:
 * - Connections (TTL 2 h)
 * - Vehicles    (TTL 60 s, PK="REGION#patna", SK="VEH#<vehicleId>")
 * - Hazards     (TTL 30 min, PK="REGION#patna", SK="HZ#<ts>#<id>")
 * - Events      (TTL 2 h, PK="REGION#patna", SK="EV#<ts>#<id>")
 *
 * Uses single-region partition for the hackathon demo (<= 50 vehicles).
 */

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  CITY,
  tileForPoint,
  tilesAroundPoint,
  type LatLon,
  CONVOY_HAZARD_RADIUS_M,
  type BrakeDetectorState,
  type HazardRecord,
  type HazardType,
  type Source,
  type SpeedSample,
  type VehicleState,
} from "@kohra/core";

export const CONVOY_REGION_PK = "REGION#patna";
export const VEHICLE_SK_PREFIX = "VEH#";
export const HAZARD_SK_PREFIX = "HZ#";
export const EVENT_SK_PREFIX = "EV#";

export interface StoredConnection {
  connectionId: string;
  vehicleId: string | null;
  connectedAtMs: number;
  rateWindowStartMs: number;
  rateCount: number;
  expiresAt: number;
}

export interface StoredVehicle extends VehicleState {
  connectionId: string;
  expiresAt: number;
  brakeState: BrakeDetectorState;
}

export interface StoredConvoyEvent {
  id: string;
  kind: "brake" | "near_miss";
  vehicleId: string;
  lat: number;
  lon: number;
  source: Source;
  tsMs: number;
  detail: Record<string, unknown>;
  expiresAt: number;
}

export interface ConvoyRepository {
  putConnection(conn: StoredConnection): Promise<void>;
  getConnection(connectionId: string): Promise<StoredConnection | null>;
  updateConnectionRate(input: {
    connectionId: string;
    vehicleId: string;
    rateWindowStartMs: number;
    rateCount: number;
    expiresAt: number;
  }): Promise<void>;
  deleteConnection(connectionId: string): Promise<void>;

  putVehicle(vehicle: StoredVehicle): Promise<void>;
  getVehicle(vehicleId: string): Promise<StoredVehicle | null>;
  listVehicles(center: LatLon, radiusM: number): Promise<StoredVehicle[]>;
  deleteVehicle(vehicleId: string): Promise<void>;

  putHazard(hazard: HazardRecord): Promise<void>;
  listActiveHazards(nowEpochSeconds: number, center: LatLon, radiusM: number): Promise<HazardRecord[]>;

  putEvent(event: StoredConvoyEvent): Promise<void>;
}

function padTs(tsMs: number): string {
  return String(Math.max(0, Math.trunc(tsMs))).padStart(13, "0");
}

export function vehicleSortKey(vehicleId: string): string {
  return `${VEHICLE_SK_PREFIX}${vehicleId}`;
}

export function hazardSortKey(tsMs: number, id: string): string {
  return `${HAZARD_SK_PREFIX}${padTs(tsMs)}#${id}`;
}

export function eventSortKey(tsMs: number, id: string): string {
  return `${EVENT_SK_PREFIX}${padTs(tsMs)}#${id}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseBrakeState(raw: unknown): BrakeDetectorState {
  if (!isRecord(raw)) {
    return {
      samples: [],
      consecutiveBrakeCount: 0,
      lastSmoothedSpeedMs: null,
      lastSmoothedTsMs: null,
      lastEventTsMs: null,
    };
  }
  const samples: SpeedSample[] = [];
  if (Array.isArray(raw.samples)) {
    for (const s of raw.samples) {
      if (!isRecord(s)) continue;
      const tsMs = Number(s.tsMs);
      const speedMs = Number(s.speedMs);
      const accuracyM = Number(s.accuracyM);
      if (Number.isFinite(tsMs) && Number.isFinite(speedMs) && Number.isFinite(accuracyM)) {
        samples.push({ tsMs, speedMs, accuracyM });
      }
    }
  }
  return {
    samples,
    consecutiveBrakeCount: Number.isFinite(Number(raw.consecutiveBrakeCount))
      ? Number(raw.consecutiveBrakeCount)
      : 0,
    lastSmoothedSpeedMs:
      raw.lastSmoothedSpeedMs === null || raw.lastSmoothedSpeedMs === undefined
        ? null
        : Number(raw.lastSmoothedSpeedMs),
    lastSmoothedTsMs:
      raw.lastSmoothedTsMs === null || raw.lastSmoothedTsMs === undefined
        ? null
        : Number(raw.lastSmoothedTsMs),
    lastEventTsMs:
      raw.lastEventTsMs === null || raw.lastEventTsMs === undefined
        ? null
        : Number(raw.lastEventTsMs),
  };
}

function toStoredVehicle(item: Record<string, unknown>): StoredVehicle {
  return {
    vehicleId: String(item.vehicleId),
    lat: Number(item.lat),
    lon: Number(item.lon),
    speedMs: Number(item.speedMs),
    headingDeg: Number(item.headingDeg),
    accuracyM: Number(item.accuracyM),
    tsMs: Number(item.ts),
    connectionId: String(item.connectionId),
    source: item.source === "SIM" ? "SIM" : "LIVE",
    expiresAt: Number(item.expiresAt),
    brakeState: parseBrakeState(item.brakeState),
  };
}

function toHazardRecord(item: Record<string, unknown>): HazardRecord {
  const headingRaw = item.headingDeg;
  return {
    id: String(item.id),
    type: String(item.type) as HazardType,
    lat: Number(item.lat),
    lon: Number(item.lon),
    headingDeg: headingRaw === null || headingRaw === undefined ? null : Number(headingRaw),
    source: item.source === "SIM" ? "SIM" : "LIVE",
    tsMs: Number(item.ts),
    expiresAt: Number(item.expiresAt),
  };
}

export interface ConvoyTableNames {
  connectionsTable?: string;
  vehiclesTable?: string;
  hazardsTable?: string;
  eventsTable?: string;
}

export class DynamoConvoyRepository implements ConvoyRepository {
  private readonly doc: DynamoDBDocumentClient;

  constructor(
    private readonly tables: ConvoyTableNames,
    doc?: DynamoDBDocumentClient,
  ) {
    this.doc =
      doc ??
      DynamoDBDocumentClient.from(new DynamoDBClient({}), {
        marshallOptions: { removeUndefinedValues: true },
      });
  }

  private requireTable(name: keyof ConvoyTableNames): string {
    const table = this.tables[name];
    if (typeof table !== "string" || table.length === 0) {
      throw new Error(`Missing table configuration: ${name}`);
    }
    return table;
  }

  async putConnection(conn: StoredConnection): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.requireTable("connectionsTable"),
        Item: conn,
      }),
    );
  }

  async getConnection(connectionId: string): Promise<StoredConnection | null> {
    const out = await this.doc.send(
      new GetCommand({
        TableName: this.requireTable("connectionsTable"),
        Key: { connectionId },
      }),
    );
    const item = out.Item;
    if (!isRecord(item)) return null;
    return {
      connectionId: String(item.connectionId),
      vehicleId:
        item.vehicleId === null || item.vehicleId === undefined ? null : String(item.vehicleId),
      connectedAtMs: Number(item.connectedAtMs),
      rateWindowStartMs: Number(item.rateWindowStartMs),
      rateCount: Number(item.rateCount),
      expiresAt: Number(item.expiresAt),
    };
  }

  async updateConnectionRate(input: {
    connectionId: string;
    vehicleId: string;
    rateWindowStartMs: number;
    rateCount: number;
    expiresAt: number;
  }): Promise<void> {
    await this.doc.send(
      new UpdateCommand({
        TableName: this.requireTable("connectionsTable"),
        Key: { connectionId: input.connectionId },
        UpdateExpression:
          "SET vehicleId = :vid, rateWindowStartMs = :win, rateCount = :cnt, expiresAt = :exp",
        ExpressionAttributeValues: {
          ":vid": input.vehicleId,
          ":win": input.rateWindowStartMs,
          ":cnt": input.rateCount,
          ":exp": input.expiresAt,
        },
      }),
    );
  }

  async deleteConnection(connectionId: string): Promise<void> {
    await this.doc.send(
      new DeleteCommand({
        TableName: this.requireTable("connectionsTable"),
        Key: { connectionId },
      }),
    );
  }

  async putVehicle(vehicle: StoredVehicle): Promise<void> {
    const table = this.requireTable("vehiclesTable");
    const previous = await this.getVehicle(vehicle.vehicleId);
    const tile = tileForPoint(vehicle).id;
    const item = {
      vehicleId: vehicle.vehicleId, lat: vehicle.lat, lon: vehicle.lon,
      speedMs: vehicle.speedMs, headingDeg: vehicle.headingDeg, accuracyM: vehicle.accuracyM,
      ts: vehicle.tsMs, connectionId: vehicle.connectionId, source: vehicle.source,
      expiresAt: vehicle.expiresAt, brakeState: vehicle.brakeState,
    };
    await this.doc.send(new PutCommand({
      TableName: table, Item: { ...item, pk: "VEHICLE#" + vehicle.vehicleId, sk: "CURRENT" },
    }));
    await this.doc.send(new PutCommand({
      TableName: table, Item: { ...item, pk: "TILE#" + tile, sk: vehicleSortKey(vehicle.vehicleId) },
    }));
    if (previous !== null && tileForPoint(previous).id !== tile) {
      await this.doc.send(new DeleteCommand({ TableName: table, Key: {
        pk: "TILE#" + tileForPoint(previous).id, sk: vehicleSortKey(vehicle.vehicleId),
      } }));
    }
  }

  async getVehicle(vehicleId: string): Promise<StoredVehicle | null> {
    const out = await this.doc.send(new GetCommand({
      TableName: this.requireTable("vehiclesTable"),
      Key: { pk: "VEHICLE#" + vehicleId, sk: "CURRENT" },
      ConsistentRead: true,
    }));
    return isRecord(out.Item) ? toStoredVehicle(out.Item) : null;
  }

  private async queryTiles(table: string, center: LatLon, radiusM: number, prefix: string) {
    const results: Record<string, unknown>[] = [];
    await Promise.all(tilesAroundPoint(center, radiusM).map(async (tile) => {
      let cursor: Record<string, unknown> | undefined;
      do {
        const out = await this.doc.send(new QueryCommand({
          TableName: table,
          KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
          ExpressionAttributeValues: { ":pk": "TILE#" + tile.id, ":prefix": prefix },
          ...(cursor === undefined ? {} : { ExclusiveStartKey: cursor }),
        }));
        for (const item of out.Items ?? []) if (isRecord(item)) results.push(item);
        cursor = out.LastEvaluatedKey as Record<string, unknown> | undefined;
      } while (cursor !== undefined);
    }));
    return results;
  }

  async listVehicles(center: LatLon = CITY.center, radiusM = CONVOY_HAZARD_RADIUS_M): Promise<StoredVehicle[]> {
    const items = await this.queryTiles(this.requireTable("vehiclesTable"), center, radiusM, VEHICLE_SK_PREFIX);
    const latest = new Map<string, StoredVehicle>();
    for (const vehicle of items.map(toStoredVehicle)) {
      const previous = latest.get(vehicle.vehicleId);
      if (previous === undefined || vehicle.tsMs > previous.tsMs) latest.set(vehicle.vehicleId, vehicle);
    }
    return [...latest.values()];
  }

  async deleteVehicle(vehicleId: string): Promise<void> {
    const table = this.requireTable("vehiclesTable");
    const vehicle = await this.getVehicle(vehicleId);
    if (vehicle === null) return;
    await this.doc.send(new DeleteCommand({ TableName: table, Key: {
      pk: "TILE#" + tileForPoint(vehicle).id, sk: vehicleSortKey(vehicleId),
    } }));
    await this.doc.send(new DeleteCommand({ TableName: table, Key: { pk: "VEHICLE#" + vehicleId, sk: "CURRENT" } }));
  }

  async putHazard(hazard: HazardRecord): Promise<void> {
    await this.doc.send(new PutCommand({
      TableName: this.requireTable("hazardsTable"),
      Item: {
        pk: "TILE#" + tileForPoint(hazard).id, sk: hazardSortKey(hazard.tsMs, hazard.id),
        id: hazard.id, type: hazard.type, lat: hazard.lat, lon: hazard.lon,
        headingDeg: hazard.headingDeg ?? null, source: hazard.source, ts: hazard.tsMs,
        expiresAt: hazard.expiresAt,
      },
    }));
  }

  async listActiveHazards(nowEpochSeconds: number, center: LatLon = CITY.center, radiusM = CONVOY_HAZARD_RADIUS_M): Promise<HazardRecord[]> {
    const items = await this.queryTiles(this.requireTable("hazardsTable"), center, radiusM, HAZARD_SK_PREFIX);
    return items.map(toHazardRecord).filter((hazard) => hazard.expiresAt > nowEpochSeconds);
  }

  async putEvent(event: StoredConvoyEvent): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.requireTable("eventsTable"),
        Item: {
          pk: "TILE#" + tileForPoint(event).id,
          sk: eventSortKey(event.tsMs, event.id),
          id: event.id,
          kind: event.kind,
          vehicleId: event.vehicleId,
          lat: event.lat,
          lon: event.lon,
          source: event.source,
          ts: event.tsMs,
          detail: event.detail,
          expiresAt: event.expiresAt,
        },
      }),
    );
  }
}

export function createDynamoConvoyRepositoryFromEnv(): DynamoConvoyRepository {
  return new DynamoConvoyRepository({
    connectionsTable: process.env.CONNECTIONS_TABLE,
    vehiclesTable: process.env.VEHICLES_TABLE,
    hazardsTable: process.env.HAZARDS_TABLE,
    eventsTable: process.env.EVENTS_TABLE,
  });
}
