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
  CONVOY_REGION_ID,
  type BrakeDetectorState,
  type HazardRecord,
  type HazardType,
  type Source,
  type SpeedSample,
  type VehicleState,
} from "@kohra/core";

export const CONVOY_REGION_PK = `REGION#${CONVOY_REGION_ID}`;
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
  listVehicles(): Promise<StoredVehicle[]>;
  deleteVehicle(vehicleId: string): Promise<void>;

  putHazard(hazard: HazardRecord): Promise<void>;
  listActiveHazards(nowEpochSeconds: number): Promise<HazardRecord[]>;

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
    await this.doc.send(
      new PutCommand({
        TableName: this.requireTable("vehiclesTable"),
        Item: {
          pk: CONVOY_REGION_PK,
          sk: vehicleSortKey(vehicle.vehicleId),
          vehicleId: vehicle.vehicleId,
          lat: vehicle.lat,
          lon: vehicle.lon,
          speedMs: vehicle.speedMs,
          headingDeg: vehicle.headingDeg,
          accuracyM: vehicle.accuracyM,
          ts: vehicle.tsMs,
          connectionId: vehicle.connectionId,
          source: vehicle.source,
          expiresAt: vehicle.expiresAt,
          brakeState: vehicle.brakeState,
        },
      }),
    );
  }

  async getVehicle(vehicleId: string): Promise<StoredVehicle | null> {
    const out = await this.doc.send(
      new GetCommand({
        TableName: this.requireTable("vehiclesTable"),
        Key: { pk: CONVOY_REGION_PK, sk: vehicleSortKey(vehicleId) },
      }),
    );
    return isRecord(out.Item) ? toStoredVehicle(out.Item) : null;
  }

  async listVehicles(): Promise<StoredVehicle[]> {
    const vehicles: StoredVehicle[] = [];
    let exclusiveStartKey: Record<string, unknown> | undefined;
    const tableName = this.requireTable("vehiclesTable");

    do {
      const out = await this.doc.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
          ExpressionAttributeValues: {
            ":pk": CONVOY_REGION_PK,
            ":prefix": VEHICLE_SK_PREFIX,
          },
          ...(exclusiveStartKey !== undefined ? { ExclusiveStartKey: exclusiveStartKey } : {}),
        }),
      );
      for (const item of out.Items ?? []) {
        if (isRecord(item)) vehicles.push(toStoredVehicle(item));
      }
      exclusiveStartKey = out.LastEvaluatedKey as Record<string, unknown> | undefined;
    } while (exclusiveStartKey !== undefined);

    return vehicles;
  }

  async deleteVehicle(vehicleId: string): Promise<void> {
    await this.doc.send(
      new DeleteCommand({
        TableName: this.requireTable("vehiclesTable"),
        Key: { pk: CONVOY_REGION_PK, sk: vehicleSortKey(vehicleId) },
      }),
    );
  }

  async putHazard(hazard: HazardRecord): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.requireTable("hazardsTable"),
        Item: {
          pk: CONVOY_REGION_PK,
          sk: hazardSortKey(hazard.tsMs, hazard.id),
          id: hazard.id,
          type: hazard.type,
          lat: hazard.lat,
          lon: hazard.lon,
          headingDeg: hazard.headingDeg ?? null,
          source: hazard.source,
          ts: hazard.tsMs,
          expiresAt: hazard.expiresAt,
        },
      }),
    );
  }

  async listActiveHazards(nowEpochSeconds: number): Promise<HazardRecord[]> {
    const hazards: HazardRecord[] = [];
    let exclusiveStartKey: Record<string, unknown> | undefined;
    const tableName = this.requireTable("hazardsTable");

    do {
      const out = await this.doc.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
          ExpressionAttributeValues: {
            ":pk": CONVOY_REGION_PK,
            ":prefix": HAZARD_SK_PREFIX,
          },
          ...(exclusiveStartKey !== undefined ? { ExclusiveStartKey: exclusiveStartKey } : {}),
        }),
      );
      for (const item of out.Items ?? []) {
        if (!isRecord(item)) continue;
        const record = toHazardRecord(item);
        if (record.expiresAt > nowEpochSeconds) {
          hazards.push(record);
        }
      }
      exclusiveStartKey = out.LastEvaluatedKey as Record<string, unknown> | undefined;
    } while (exclusiveStartKey !== undefined);

    return hazards;
  }

  async putEvent(event: StoredConvoyEvent): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.requireTable("eventsTable"),
        Item: {
          pk: CONVOY_REGION_PK,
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
