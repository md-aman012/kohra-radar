/** Lambda entry point: WebSocket $connect */

import { createConnectHandler } from "../../lib/convoy/connect.js";
import { createDynamoConvoyRepositoryFromEnv } from "../../lib/convoy/repository.js";

export const handler = createConnectHandler({
  repo: createDynamoConvoyRepositoryFromEnv(),
  now: () => Date.now(),
});
