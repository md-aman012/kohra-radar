/** Lambda entry point: GET /v1/fog */

import { createGetFogHandler } from "../lib/get-fog.js";
import { fetchTileForecast } from "../lib/forecast.js";
import { createDynamoFogRepositoryFromEnv } from "../lib/repository.js";

export const handler = createGetFogHandler({
  repo: createDynamoFogRepositoryFromEnv(),
  now: () => Date.now(),
  fetchForecast: fetchTileForecast,
});
