/** Lambda entry point: HTTP POST /v1/hazards */

import { createPostHazardHandler } from "../../lib/convoy/hazards-http.js";
import { createDynamoConvoyRepositoryFromEnv } from "../../lib/convoy/repository.js";

export const handler = createPostHazardHandler({
  repo: createDynamoConvoyRepositoryFromEnv(),
  now: () => Date.now(),
});
