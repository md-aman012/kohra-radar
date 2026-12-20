/** Persistence boundary and DynamoDB single-table adapter. */

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";
import { tileForPoint, type ForecastSample, type FusionReport, type ReportMode, type Source } from "@kohra/core";

/** A stored report adds only operational metadata to the pure fusion record. */
export interface StoredReport extends FusionReport {
  /** Salted SHA-256 of the client device ID; never returned by the API. */
  deviceHash: string;
  receivedAtMs: number;
}

export interface StoredForecast {
  fetchedAtMs: number;
  provider: string;
  samples: ForecastSample[];
}

export interface FogRepository {
  putReport(report: StoredReport, ttlEpochSeconds: number): Promise<void>;
  /** Reports for one dataset with observedAtMs >= sinceObservedAtMs, oldest first. */
  listReportsSince(source: Source, sinceObservedAtMs: number, tileId?: string): Promise<FusionReport[]>;
  getForecast(tileId?: string): Promise<StoredForecast | null>;
  putForecast(forecast: StoredForecast, tileId?: string): Promise<void>;
}

export const REPORT_PK_PREFIX = "REPORT#";
export const FORECAST_PK = "FORECAST";
export const FORECAST_SK = "LATEST";

/** Zero-padded observedAtMs keeps lexicographic sort equal to time order. */
export function reportSortKey(observedAtMs: number, id: string): string {
  return `${String(Math.max(0, Math.trunc(observedAtMs))).padStart(13, "0")}#${id}`;
}

function reportPk(source: Source, tileId?: string): string {
  return `${REPORT_PK_PREFIX}${source}${tileId === undefined ? "" : "#" + tileId}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toFusionReport(item: Record<string, unknown>): FusionReport {
  return {
    id: String(item.id),
    lat: Number(item.lat),
    lon: Number(item.lon),
    accuracyM: Number(item.accuracyM),
    mode: (item.mode === "landmark" ? "landmark" : "generic") as ReportMode,
    minM: Number(item.minM),
    maxM: item.maxM === null || item.maxM === undefined ? null : Number(item.maxM),
    observedAtMs: Number(item.observedAtMs),
    source: (item.source === "SIM" ? "SIM" : "LIVE") as Source,
  };
}

function toForecastSample(value: unknown): ForecastSample | null {
  if (!isRecord(value)) return null;
  const lat = Number(value.lat);
  const lon = Number(value.lon);
  const visibilityM =
    value.visibilityM === null || value.visibilityM === undefined
      ? null
      : Number(value.visibilityM);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (visibilityM !== null && !Number.isFinite(visibilityM)) return null;
  return { lat, lon, visibilityM };
}

export class DynamoFogRepository implements FogRepository {
  private readonly doc: DynamoDBDocumentClient;

  constructor(
    private readonly tableName: string,
    doc?: DynamoDBDocumentClient,
  ) {
    this.doc =
      doc ??
      DynamoDBDocumentClient.from(new DynamoDBClient({}), {
        marshallOptions: { removeUndefinedValues: true },
      });
  }

  async putReport(report: StoredReport, ttlEpochSeconds: number): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: reportPk(report.source, tileForPoint(report).id),
          sk: reportSortKey(report.observedAtMs, report.id),
          id: report.id,
          source: report.source,
          lat: report.lat,
          lon: report.lon,
          accuracyM: report.accuracyM,
          mode: report.mode,
          minM: report.minM,
          maxM: report.maxM,
          observedAtMs: report.observedAtMs,
          receivedAtMs: report.receivedAtMs,
          deviceHash: report.deviceHash,
          ttl: ttlEpochSeconds,
        },
      }),
    );
  }

  async listReportsSince(source: Source, sinceObservedAtMs: number, tileId?: string): Promise<FusionReport[]> {
    const reports: FusionReport[] = [];
    let exclusiveStartKey: Record<string, unknown> | undefined;

    do {
      const output = await this.doc.send(
        new QueryCommand({
          TableName: this.tableName,
          KeyConditionExpression: "pk = :pk AND sk >= :minSk",
          ExpressionAttributeValues: {
            ":pk": reportPk(source, tileId),
            ":minSk": reportSortKey(sinceObservedAtMs, ""),
          },
          ...(exclusiveStartKey !== undefined ? { ExclusiveStartKey: exclusiveStartKey } : {}),
        }),
      );
      for (const item of output.Items ?? []) {
        if (isRecord(item)) reports.push(toFusionReport(item));
      }
      exclusiveStartKey = output.LastEvaluatedKey as Record<string, unknown> | undefined;
    } while (exclusiveStartKey !== undefined);

    return reports;
  }

  async getForecast(tileId?: string): Promise<StoredForecast | null> {
    const output = await this.doc.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: tileId === undefined ? FORECAST_PK : "FORECAST#" + tileId, sk: FORECAST_SK },
      }),
    );
    const item = output.Item;
    if (!isRecord(item)) return null;
    const fetchedAtMs = Number(item.fetchedAtMs);
    if (!Number.isFinite(fetchedAtMs) || typeof item.provider !== "string") return null;
    if (!Array.isArray(item.samples)) return null;

    const samples: ForecastSample[] = [];
    for (const rawSample of item.samples) {
      const sample = toForecastSample(rawSample);
      if (sample !== null) samples.push(sample);
    }
    return { fetchedAtMs, provider: item.provider, samples };
  }

  async putForecast(forecast: StoredForecast, tileId?: string): Promise<void> {
    await this.doc.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: tileId === undefined ? FORECAST_PK : "FORECAST#" + tileId,
          sk: FORECAST_SK,
          fetchedAtMs: forecast.fetchedAtMs,
          provider: forecast.provider,
          samples: forecast.samples,
          ...(tileId === undefined ? {} : { ttl: Math.floor(forecast.fetchedAtMs / 1000) + 86400 }),
        },
      }),
    );
  }
}

/** Lambda entry helper: read TABLE_NAME and build a DynamoDB-backed repository. */
export function createDynamoFogRepositoryFromEnv(): DynamoFogRepository {
  const tableName = process.env.TABLE_NAME;
  if (typeof tableName !== "string" || tableName.length === 0) {
    throw new Error("TABLE_NAME environment variable is required");
  }
  return new DynamoFogRepository(tableName);
}
