/** Lambda entry point: EventBridge refresh every 30 minutes */

import { fetchOpenMeteoForecast } from "../lib/forecast.js";
import { createRefreshForecastHandler } from "../lib/refresh-forecast.js";
import { createDynamoFogRepositoryFromEnv } from "../lib/repository.js";

export const handler = createRefreshForecastHandler({
  repo: createDynamoFogRepositoryFromEnv(),
  now: () => Date.now(),
  fetchForecast: (nowMs) => fetchOpenMeteoForecast(nowMs),
});
