/** Lambda entry point: POST /v1/reports */

import { createDynamoFogRepositoryFromEnv } from "../lib/repository.js";
import { createSubmitReportHandler } from "../lib/submit-report.js";

export const handler = createSubmitReportHandler({
  repo: createDynamoFogRepositoryFromEnv(),
  now: () => Date.now(),
  deviceSalt: process.env.DEVICE_HASH_SALT ?? "",
});
