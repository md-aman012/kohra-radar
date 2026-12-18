/** Lambda entry point: GET /v1/landmarks */

import { createListLandmarksHandler } from "../lib/list-landmarks.js";

export const handler = createListLandmarksHandler();
