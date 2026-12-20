import { afterEach, describe, expect, it } from "vitest";
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  type DynamoDBDocumentClient,
} from "@aws-sdk/lib-dynamodb";
import {
  DynamoFogRepository,
  FORECAST_PK,
  FORECAST_SK,
  REPORT_PK_PREFIX,
  createDynamoFogRepositoryFromEnv,
  reportSortKey,
  type StoredReport,
} from "../src/lib/repository.js";
import { NOW } from "./helpers.js";
import { tileForPoint } from "@kohra/core";

type SentCommand = PutCommand | QueryCommand | GetCommand;

class FakeDocumentClient {
  readonly commands: SentCommand[] = [];
  readonly responses: unknown[] = [];

  async send(command: SentCommand): Promise<unknown> {
    this.commands.push(command);
    if (this.responses.length === 0) return {};
    return this.responses.shift();
  }
}

function setup() {
  const fake = new FakeDocumentClient();
  const repo = new DynamoFogRepository("KohraTable", fake as unknown as DynamoDBDocumentClient);
  return { fake, repo };
}

const REPORT: StoredReport = {
  id: "report-1",
  lat: 25.6073,
  lon: 85.1245,
  accuracyM: 12,
  mode: "generic",
  minM: 100,
  maxM: 200,
  observedAtMs: NOW,
  source: "LIVE",
  deviceHash: "a".repeat(64),
  receivedAtMs: NOW,
};

const STORED_ITEM = {
  pk: "REPORT#LIVE",
  sk: `${reportSortKey(NOW, "report-1")}`,
  id: "report-2",
  source: "LIVE",
  lat: 25.6,
  lon: 85.1,
  accuracyM: 20,
  mode: "landmark",
  minM: 60,
  maxM: null,
  observedAtMs: NOW,
  deviceHash: "should-not-leave-repository",
  receivedAtMs: NOW,
  ttl: 123,
};

afterEach(() => {
  delete process.env.TABLE_NAME;
});

describe("DynamoDB key helpers", () => {
  it("zero-pads observedAtMs so string order equals time order", () => {
    expect(reportSortKey(999, "a")).toBe("0000000000999#a");
    expect(reportSortKey(NOW, "b")).toBe(`${NOW}#b`);
    expect(reportSortKey(999, "z") < reportSortKey(1000, "a")).toBe(true);
    expect(reportSortKey(NOW, "a") < reportSortKey(NOW, "b")).toBe(true);
    expect(reportSortKey(-50, "a")).toBe("0000000000000#a");
    expect(REPORT_PK_PREFIX).toBe("REPORT#");
  });
});

describe("DynamoFogRepository command mapping", () => {
  it("writes reports with source-partitioned keys, rounded fields, device hash and TTL", async () => {
    const { fake, repo } = setup();
    await repo.putReport(REPORT, 1_800_000_000);
    expect(fake.commands).toHaveLength(1);
    const command = fake.commands[0];
    expect(command).toBeInstanceOf(PutCommand);
    const input = (command as PutCommand).input;
    expect(input.TableName).toBe("KohraTable");
    expect(input.Item).toEqual({
      pk: "REPORT#LIVE#" + tileForPoint(REPORT).id,
      sk: `${NOW}#report-1`,
      id: "report-1",
      source: "LIVE",
      lat: 25.6073,
      lon: 85.1245,
      accuracyM: 12,
      mode: "generic",
      minM: 100,
      maxM: 200,
      observedAtMs: NOW,
      receivedAtMs: NOW,
      deviceHash: "a".repeat(64),
      ttl: 1_800_000_000,
    });
  });

  it("queries only the requested dataset, paginates and strips stored-only fields", async () => {
    const { fake, repo } = setup();
    fake.responses.push(
      {
        Items: [STORED_ITEM],
        LastEvaluatedKey: { pk: "REPORT#LIVE", sk: "cursor" },
      },
      {
        Items: [
          {
            ...STORED_ITEM,
            id: "report-3",
            source: "LIVE",
            mode: "generic",
            minM: 200,
            maxM: 500,
            observedAtMs: NOW + 1000,
          },
        ],
      },
    );
    const since = NOW - 3 * 3600 * 1000;
    const reports = await repo.listReportsSince("LIVE", since);

    expect(fake.commands).toHaveLength(2);
    const first = fake.commands[0] as QueryCommand;
    expect(first.input.TableName).toBe("KohraTable");
    expect(first.input.KeyConditionExpression).toBe("pk = :pk AND sk >= :minSk");
    expect(first.input.ExpressionAttributeValues).toEqual({
      ":pk": "REPORT#LIVE",
      ":minSk": `${since}#`,
    });
    expect(first.input.ExclusiveStartKey).toBeUndefined();
    const second = fake.commands[1] as QueryCommand;
    expect(second.input.ExclusiveStartKey).toEqual({ pk: "REPORT#LIVE", sk: "cursor" });

    expect(reports).toEqual([
      {
        id: "report-2",
        lat: 25.6,
        lon: 85.1,
        accuracyM: 20,
        mode: "landmark",
        minM: 60,
        maxM: null,
        observedAtMs: NOW,
        source: "LIVE",
      },
      {
        id: "report-3",
        lat: 25.6,
        lon: 85.1,
        accuracyM: 20,
        mode: "generic",
        minM: 200,
        maxM: 500,
        observedAtMs: NOW + 1000,
        source: "LIVE",
      },
    ]);
    expect(JSON.stringify(reports)).not.toContain("should-not-leave-repository");
    expect(JSON.stringify(reports)).not.toContain("deviceHash");
  });

  it("queries the SIM partition independently", async () => {
    const { fake, repo } = setup();
    fake.responses.push({ Items: [] });
    await repo.listReportsSince("SIM", NOW);
    const command = fake.commands[0] as QueryCommand;
    expect(command.input.ExpressionAttributeValues?.[":pk"]).toBe("REPORT#SIM");
    expect(command.input.ExpressionAttributeValues?.[":minSk"]).toBe(`${NOW}#`);
  });

  it("reads and validates the latest forecast item", async () => {
    const { fake, repo } = setup();
    fake.responses.push({});
    expect(await repo.getForecast()).toBeNull();
    const getCommand = fake.commands[0] as GetCommand;
    expect(getCommand.input).toEqual({
      TableName: "KohraTable",
      Key: { pk: FORECAST_PK, sk: FORECAST_SK },
    });
    expect(FORECAST_PK).toBe("FORECAST");
    expect(FORECAST_SK).toBe("LATEST");

    fake.responses.push({
      Item: {
        pk: FORECAST_PK,
        sk: FORECAST_SK,
        provider: "open-meteo",
        fetchedAtMs: NOW,
        samples: [
          { lat: 25.6, lon: 85.1, visibilityM: 800 },
          { lat: "bad", lon: 85.1, visibilityM: 800 },
          { lat: 25.7, lon: 85.2, visibilityM: null },
          "not-an-object",
        ],
      },
    });
    const forecast = await repo.getForecast();
    expect(forecast).toEqual({
      fetchedAtMs: NOW,
      provider: "open-meteo",
      samples: [
        { lat: 25.6, lon: 85.1, visibilityM: 800 },
        { lat: 25.7, lon: 85.2, visibilityM: null },
      ],
    });

    fake.responses.push({ Item: { fetchedAtMs: "nope", provider: "open-meteo", samples: [] } });
    expect(await repo.getForecast()).toBeNull();
    fake.responses.push({ Item: { fetchedAtMs: NOW, provider: 42, samples: [] } });
    expect(await repo.getForecast()).toBeNull();
    fake.responses.push({ Item: { fetchedAtMs: NOW, provider: "open-meteo", samples: "bad" } });
    expect(await repo.getForecast()).toBeNull();
  });

  it("writes the latest forecast item at the fixed key", async () => {
    const { fake, repo } = setup();
    const forecast = {
      fetchedAtMs: NOW,
      provider: "open-meteo",
      samples: [{ lat: 25.6, lon: 85.1, visibilityM: 800 }],
    };
    await repo.putForecast(forecast);
    expect(fake.commands).toHaveLength(1);
    const command = fake.commands[0];
    expect(command).toBeInstanceOf(PutCommand);
    expect((command as PutCommand).input).toEqual({
      TableName: "KohraTable",
      Item: {
        pk: FORECAST_PK,
        sk: FORECAST_SK,
        fetchedAtMs: NOW,
        provider: "open-meteo",
        samples: forecast.samples,
      },
    });
  });

  it("builds from TABLE_NAME and fails clearly when it is missing", () => {
    expect(() => createDynamoFogRepositoryFromEnv()).toThrow(/TABLE_NAME/);
    process.env.TABLE_NAME = "KohraTable";
    expect(createDynamoFogRepositoryFromEnv()).toBeInstanceOf(DynamoFogRepository);
  });
});
