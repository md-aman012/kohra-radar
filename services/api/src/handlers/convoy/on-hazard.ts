/** Lambda entry point: WebSocket `hazard` */

import { createOnHazardHandler } from "../../lib/convoy/on-hazard.js";
import { ApiGatewayWsPublisher } from "../../lib/convoy/publisher.js";
import { createDynamoConvoyRepositoryFromEnv } from "../../lib/convoy/repository.js";

export const handler = createOnHazardHandler({
  repo: createDynamoConvoyRepositoryFromEnv(),
  publisher: new ApiGatewayWsPublisher(),
  now: () => Date.now(),
});
