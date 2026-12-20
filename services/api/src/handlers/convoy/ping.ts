/** Lambda entry point: WebSocket `ping` */

import { createPingHandler } from "../../lib/convoy/ping.js";
import { ApiGatewayWsPublisher } from "../../lib/convoy/publisher.js";

export const handler = createPingHandler({
  publisher: new ApiGatewayWsPublisher(),
  now: () => Date.now(),
});
