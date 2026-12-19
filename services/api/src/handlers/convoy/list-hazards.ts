/** Lambda entry point: HTTP GET /v1/hazards */

import { createListHazardsHandler } from "../../lib/convoy/hazards-http.js";
import { createDynamoConvoyRepositoryFromEnv } from "../../lib/convoy/repository.js";

export const handler = createListHazardsHandler({
  repo: createDynamoConvoyRepositoryFromEnv(),
  now: () => Date.now(),
});
