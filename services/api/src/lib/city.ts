/** City summary embedded in API responses. */

import { CITY, type CitySummary } from "@kohra/core";

export const CITY_SUMMARY: CitySummary = {
  id: CITY.id,
  name: CITY.name,
  nameHi: CITY.nameHi,
  center: { lat: CITY.center.lat, lon: CITY.center.lon },
  bbox: { ...CITY.bbox },
  timezone: CITY.timezone,
};
