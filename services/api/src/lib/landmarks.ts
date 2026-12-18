/** Committed Patna landmark dataset bundled into the API Lambdas. */

import type { Landmark } from "@kohra/core";
import rawLandmarks from "../../../../data/landmarks/patna.json";

/**
 * Validated by scripts/fetch-landmarks.ts and packages/core/test/landmarks-data.test.ts
 * (unique stable OSM IDs, non-empty names, inside Patna bbox). The JSON import is typed as
 * generic JSON, hence the cast.
 */
export const PATNA_LANDMARKS: readonly Landmark[] = rawLandmarks as unknown as Landmark[];
