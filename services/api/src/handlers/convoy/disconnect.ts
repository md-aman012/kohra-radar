/** Lambda entry point: WebSocket $disconnect */

import { createDisconnectHandler } from "../../lib/convoy/disconnect.js";
import { createDynamoConvoyRepositoryFromEnv } from "../../lib/convoy/repository.js";

export const handler = createDisconnectHandler({
  repo: createDynamoConvoyRepositoryFromEnv(),
  now: () => Date.now(),
});
