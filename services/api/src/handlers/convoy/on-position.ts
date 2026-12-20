/** Lambda entry point: WebSocket `pos` */

import { ConvoyFogCache } from "../../lib/convoy/fog-cache.js";
import { createOnPositionHandler } from "../../lib/convoy/on-position.js";
import { ApiGatewayWsPublisher } from "../../lib/convoy/publisher.js";
import { createDynamoConvoyRepositoryFromEnv } from "../../lib/convoy/repository.js";
import { createDynamoFogRepositoryFromEnv } from "../../lib/repository.js";

export const handler = createOnPositionHandler({
  repo: createDynamoConvoyRepositoryFromEnv(),
  fogCache: new ConvoyFogCache(createDynamoFogRepositoryFromEnv()),
  publisher: new ApiGatewayWsPublisher(),
  now: () => Date.now(),
});
