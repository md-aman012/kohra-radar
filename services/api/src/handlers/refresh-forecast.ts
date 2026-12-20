/** Lambda entry point: EventBridge refresh every 30 minutes */

import { CITY, tileForPoint } from "@kohra/core";
import { fetchTileForecast } from "../lib/forecast.js";
import { createRefreshForecastHandler } from "../lib/refresh-forecast.js";
import { createDynamoFogRepositoryFromEnv } from "../lib/repository.js";

const defaultTile = tileForPoint(CITY.center);
export const handler = createRefreshForecastHandler({
  repo: createDynamoFogRepositoryFromEnv(),
  now: () => Date.now(),
  fetchForecast: (nowMs) => fetchTileForecast(nowMs, defaultTile),
  tileId: defaultTile.id,
});
