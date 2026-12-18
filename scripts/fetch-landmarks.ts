/**
 * Fetch Patna landmarks from OpenStreetMap via the Overpass API (ONE request, cached in
 * data/landmarks/raw/), then filter, dedupe, score prominence and write
 * data/landmarks/patna.json.
 *
 * Re-running uses the cached raw response and never calls Overpass again unless
 * `--refresh` is passed explicitly.
 *
 * Data (c) OpenStreetMap contributors, ODbL 1.0.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CITY,
  buildGrid,
  clamp,
  haversineMeters,
  selectLandmarksForLadder,
  type Landmark,
  type LandmarkType,
  type LatLon,
} from "@kohra/core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const RAW_DIR = path.join(ROOT, "data", "landmarks", "raw");
const RAW_PATH = path.join(RAW_DIR, "patna-overpass.json");
const META_PATH = path.join(RAW_DIR, "patna-overpass.meta.json");
const OUT_PATH = path.join(ROOT, "data", "landmarks", "patna.json");

const OVERPASS_ENDPOINT = process.env.OVERPASS_URL ?? "https://overpass-api.de/api/interpreter";
const OVERPASS_TIMEOUT_MS = 240_000;
const USER_AGENT =
  "KohraRadar/0.1 (WeMakeDevs x AWS Winter Challenge; one-off Patna landmark fetch)";

/** Same-name features within this distance are treated as one landmark. */
const DEDUPE_RADIUS_M = 80;
const COORD_DECIMALS = 6;

/** A tall building is a fog-visible landmark once it reaches 15 m or 7 storeys. */
const MIN_TALL_BUILDING_HEIGHT_M = 15;
const MIN_TALL_BUILDING_LEVELS = 7;

/** Only mapped building footprints with one of these words count as large buildings. */
const PROMINENT_BUILDING_NAME_PATTERN = /\b(tower|towers|mall|plaza)\b/i;

/** Residential values cannot qualify on name alone (apartment blocks need real height). */
const RESIDENTIAL_BUILDING_VALUES = new Set([
  "apartments",
  "house",
  "residential",
  "dormitory",
  "terrace",
  "bungalow",
]);

/** Short codes like "A1" are not usable landmark names. */
const MIN_WORSHIP_NAME_LENGTH = 3;

/** Mapped building footprints are preferred as "large" places of worship over point nodes. */
const WORSHIP_NODE_BASE_PROMINENCE = 0.5;
const WORSHIP_BUILDING_BASE_PROMINENCE = 0.62;

const LANDMARK_TYPES: readonly LandmarkType[] = [
  "water_tower",
  "tower",
  "chimney",
  "mast",
  "place_of_worship",
  "railway_station",
  "bridge",
  "building",
  "other",
];

/**
 * A bridge/flyover name must describe the structure itself, not just a road that
 * crosses something. This drops OSM bridge-tagged segments named "Ashok Raj Path",
 * "NH22", "Howrah - Delhi Railway" etc., while keeping named flyovers, setus and paths.
 */
const STRUCTURAL_BRIDGE_NAME_PATTERN =
  /\b(flyover|overbridge|elevated|setu|pul|bridge|ganga path|atal path)\b/i;
const GENERIC_BRIDGE_NAMES = new Set(["flyover", "over bridge", "bridge"]);

/** Generic words stripped before merging split ways of the same bridge/flyover. */
const BRIDGE_NAME_NOISE_WORDS = new Set(["flyover", "overbridge", "elevated"]);

/** How a large unnamed tower/mast is shown, derived only from its OSM tags. */
function fallbackTowerName(tags: Record<string, string>): string | null {
  if (tags.man_made === "water_tower" || tags.building === "water_tower") {
    return "Unnamed water tower";
  }
  if (tags.man_made === "chimney") return "Unnamed chimney";
  if (tags.man_made === "mast") {
    return tags["tower:type"] === "lighting"
      ? "Unnamed lighting mast"
      : "Unnamed communications mast";
  }
  if (tags.man_made === "tower" || tags.man_made === "communications_tower") {
    if (tags["tower:type"] === "aircraft_control") return "Unnamed aircraft control tower";
    if (tags["communication:television"] === "yes") return "Unnamed TV tower";
    return "Unnamed communications tower";
  }
  return null;
}

interface OverpassElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface OverpassResponse {
  version?: number;
  generator?: string;
  osm3s?: { timestamp_osm_base?: string };
  remark?: string;
  elements?: OverpassElement[];
}

interface Candidate {
  landmark: Landmark;
  normalizedName: string;
  wikidata: string | null;
  /** Canonical bridge key for merging split ways; null for non-bridge landmarks. */
  bridgeKey: string | null;
}

function buildQuery(): string {
  const bbox = `${CITY.bbox.south},${CITY.bbox.west},${CITY.bbox.north},${CITY.bbox.east}`;
  return `[out:json][timeout:180];
(
  nwr["man_made"~"^(water_tower|tower|chimney|mast|communications_tower)$"](${bbox});
  nwr["building"="water_tower"](${bbox});
  nwr["amenity"="place_of_worship"](${bbox});
  nwr["railway"~"^(station|halt)$"](${bbox});
  nwr["building"]["name"](${bbox});
  way["bridge"]["name"]["highway"~"^(motorway|trunk|primary|secondary|tertiary)$"](${bbox});
  way["bridge"]["name"]["railway"](${bbox});
  nwr["man_made"="bridge"](${bbox});
  nwr["leisure"="stadium"]["name"](${bbox});
  nwr["historic"]["name"](${bbox});
  nwr["tourism"~"^(attraction|museum|viewpoint)$"]["name"](${bbox});
);
out center tags;`;
}

const OVERPASS_RETRY_BASE_MS = 20_000;
const OVERPASS_MAX_ATTEMPTS = 4;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchOverpass(query: string): Promise<string> {
  for (let attempt = 1; attempt <= OVERPASS_MAX_ATTEMPTS; attempt += 1) {
    const response = await fetch(OVERPASS_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: AbortSignal.timeout(OVERPASS_TIMEOUT_MS),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      const transient = [429, 502, 503, 504].includes(response.status);
      if (transient && attempt < OVERPASS_MAX_ATTEMPTS) {
        const waitMs = OVERPASS_RETRY_BASE_MS * 2 ** (attempt - 1);
        console.log(
          `Overpass HTTP ${response.status} (attempt ${attempt}/${OVERPASS_MAX_ATTEMPTS}); ` +
            `backing off ${Math.round(waitMs / 1000)} s.`,
        );
        await sleep(waitMs);
        continue;
      }
      throw new Error(`Overpass HTTP ${response.status}: ${body.slice(0, 300)}`);
    }

    const text = await response.text();
    const parsed = JSON.parse(text) as OverpassResponse;
    if (parsed.remark) throw new Error(`Overpass returned a remark: ${parsed.remark}`);
    if (!Array.isArray(parsed.elements)) throw new Error("Overpass response is missing elements");
    return text;
  }
  throw new Error("Overpass request exhausted retries");
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function cleanName(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const cleaned = raw.replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned : null;
}

function extractName(tags: Record<string, string>): string | null {
  return cleanName(tags.name) ?? cleanName(tags["name:en"]) ?? cleanName(tags["name:hi"]);
}

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Parse OSM height values like "45", "45 m", "45m", "150 ft". Returns metres or null. */
function parseHeight(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const match = /^\s*(\d+(?:\.\d+)?)\s*(m|metres?|meters?|ft|feet)?\s*$/i.exec(raw);
  if (match === null) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = (match[2] ?? "m").toLowerCase();
  return unit.startsWith("f") ? value * 0.3048 : value;
}

function parsePositiveNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

interface Classification {
  type: LandmarkType;
  baseProminence: number;
}

function isStructuralBridgeName(name: string): boolean {
  const normalized = normalizeName(name);
  return !GENERIC_BRIDGE_NAMES.has(normalized) && STRUCTURAL_BRIDGE_NAME_PATTERN.test(normalized);
}

/** Drops generic words so "Dhanush Setu" and "Dhanush Setu Flyover" merge. */
function bridgeKeyFor(name: string): string {
  const tokens = normalizeName(name)
    .split(" ")
    .filter((token) => token.length > 0 && !BRIDGE_NAME_NOISE_WORDS.has(token));
  return tokens.length > 0 ? tokens.join(" ") : normalizeName(name);
}

/** Decide the landmark type and whether the feature is worth keeping at all. */
function classify(
  tags: Record<string, string>,
  elementType: OverpassElement["type"],
  name: string,
  height: number | null,
): Classification | null {
  const manMade = tags.man_made;

  if (manMade === "water_tower" || tags.building === "water_tower") {
    return { type: "water_tower", baseProminence: 0.62 };
  }
  if (manMade === "chimney") return { type: "chimney", baseProminence: 0.68 };
  if (manMade === "mast") return { type: "mast", baseProminence: 0.58 };
  if (manMade === "tower" || manMade === "communications_tower") {
    return { type: "tower", baseProminence: 0.72 };
  }
  if (tags.railway === "station" || tags.railway === "halt") {
    return { type: "railway_station", baseProminence: 0.82 };
  }
  if (tags.amenity === "place_of_worship") {
    if (normalizeName(name).length < MIN_WORSHIP_NAME_LENGTH) return null;
    // Ways/relations are mapped building footprints (larger temples, mosques, churches);
    // point nodes are kept but rank below mapped buildings in the ladder.
    return {
      type: "place_of_worship",
      baseProminence:
        elementType === "node" ? WORSHIP_NODE_BASE_PROMINENCE : WORSHIP_BUILDING_BASE_PROMINENCE,
    };
  }
  if (manMade === "bridge" || (tags.bridge !== undefined && tags.bridge !== "no")) {
    if (!isStructuralBridgeName(name)) return null;
    return { type: "bridge", baseProminence: 0.7 };
  }
  if (tags.building !== undefined) {
    const levels = parsePositiveNumber(tags["building:levels"]);
    const notableTags =
      tags.wikidata !== undefined ||
      tags.wikipedia !== undefined ||
      tags.heritage !== undefined ||
      tags.historic !== undefined ||
      ["attraction", "museum", "viewpoint"].includes(tags.tourism ?? "");
    const tall =
      (height !== null && height >= MIN_TALL_BUILDING_HEIGHT_M) ||
      (levels !== null && levels >= MIN_TALL_BUILDING_LEVELS);
    const institutional =
      ["hospital", "university", "college"].includes(tags.building ?? "") ||
      ["hospital", "university", "college", "library", "townhall", "courthouse", "prison"].includes(
        tags.amenity ?? "",
      ) ||
      tags.office === "government";
    const prominentName =
      !RESIDENTIAL_BUILDING_VALUES.has(tags.building ?? "") &&
      PROMINENT_BUILDING_NAME_PATTERN.test(name);
    // Drop shops, houses, ordinary commercial sheds and other small buildings.
    if (!(notableTags || tall || institutional || prominentName)) return null;
    return { type: "building", baseProminence: height !== null || tall ? 0.58 : 0.48 };
  }
  if (
    tags.historic !== undefined ||
    tags.leisure === "stadium" ||
    ["attraction", "museum", "viewpoint"].includes(tags.tourism ?? "")
  ) {
    return { type: "other", baseProminence: 0.52 };
  }
  return null;
}

/** Deterministic 0..1 prominence score from type plus notable OSM tags. */
function computeProminence(
  tags: Record<string, string>,
  type: LandmarkType,
  baseProminence: number,
  height: number | null,
): number {
  let score = baseProminence;
  if (tags.wikidata !== undefined) score += 0.22;
  if (tags.wikipedia !== undefined) score += 0.12;
  if (tags.heritage !== undefined) score += 0.1;
  if (tags.tourism === "attraction" || tags.tourism === "museum") score += 0.08;
  if (height !== null) {
    score += Math.min(0.16, Math.max(0, Math.log10(height / 10)) * 0.25);
  }
  const levels = parsePositiveNumber(tags["building:levels"]);
  if (levels !== null) score += Math.min(0.08, levels * 0.01);

  // A place of worship without extra tags is kept, but any extra identifying tags
  // (e.g. denomination) should not count as prominence.
  if (type === "place_of_worship" && tags.religion !== undefined) score += 0.02;

  return round(clamp(score, 0.05, 1), 3);
}

function elementCenter(element: OverpassElement): LatLon | null {
  if (element.type === "node") {
    if (typeof element.lat !== "number" || typeof element.lon !== "number") return null;
    return { lat: element.lat, lon: element.lon };
  }
  if (element.center === undefined) return null;
  return { lat: element.center.lat, lon: element.center.lon };
}

function isInsideCity(point: LatLon): boolean {
  return (
    point.lat >= CITY.bbox.south &&
    point.lat <= CITY.bbox.north &&
    point.lon >= CITY.bbox.west &&
    point.lon <= CITY.bbox.east
  );
}

interface ProcessResult {
  landmarks: Landmark[];
  stats: {
    elements: number;
    keptCandidates: number;
    skipDuplicateId: number;
    skipNoName: number;
    skipNoCenter: number;
    skipOutsideBbox: number;
    skipUnclassified: number;
    skipSmallBuilding: number;
    skipRoadBridge: number;
    mergedBridgeSplitWays: number;
    dedupedNearby: number;
  };
}

function collapseBridgeCandidates(candidates: Candidate[]): {
  candidates: Candidate[];
  mergedAway: number;
} {
  const groups = new Map<string, Candidate[]>();
  const collapsed: Candidate[] = [];

  for (const candidate of candidates) {
    if (candidate.bridgeKey === null) {
      collapsed.push(candidate);
      continue;
    }
    const group = groups.get(candidate.bridgeKey);
    if (group === undefined) groups.set(candidate.bridgeKey, [candidate]);
    else group.push(candidate);
  }

  let mergedAway = 0;
  for (const group of groups.values()) {
    if (group.length === 1) {
      collapsed.push({ ...group[0]!, bridgeKey: null });
      continue;
    }

    mergedAway += group.length - 1;
    const sorted = [...group].sort((a, b) => a.landmark.id.localeCompare(b.landmark.id));

    // Modal name; ties prefer the longer (more descriptive) spelling, then alphabetical.
    const nameCounts = new Map<string, number>();
    for (const candidate of sorted) {
      nameCounts.set(candidate.landmark.name, (nameCounts.get(candidate.landmark.name) ?? 0) + 1);
    }
    const winningName = [...nameCounts.entries()].sort(
      (a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]),
    )[0]![0];
    const representative =
      sorted.find((candidate) => candidate.landmark.name === winningName) ?? sorted[0]!;

    const meanLat = sorted.reduce((total, c) => total + c.landmark.lat, 0) / sorted.length;
    const meanLon = sorted.reduce((total, c) => total + c.landmark.lon, 0) / sorted.length;
    const prominence = Math.max(...sorted.map((c) => c.landmark.prominence));

    collapsed.push({
      landmark: {
        ...representative.landmark,
        name: winningName,
        lat: round(meanLat, COORD_DECIMALS),
        lon: round(meanLon, COORD_DECIMALS),
        prominence,
      },
      normalizedName: normalizeName(winningName),
      wikidata: representative.wikidata,
      bridgeKey: null,
    });
  }

  return { candidates: collapsed, mergedAway };
}

function processElements(elements: OverpassElement[]): ProcessResult {
  const stats = {
    elements: elements.length,
    keptCandidates: 0,
    skipDuplicateId: 0,
    skipNoName: 0,
    skipNoCenter: 0,
    skipOutsideBbox: 0,
    skipUnclassified: 0,
    skipSmallBuilding: 0,
    skipRoadBridge: 0,
    mergedBridgeSplitWays: 0,
    dedupedNearby: 0,
  };

  const seenIds = new Set<string>();
  const collected: Candidate[] = [];

  for (const element of elements) {
    const id = `${element.type}-${element.id}`;
    if (seenIds.has(id)) {
      stats.skipDuplicateId += 1;
      continue;
    }
    seenIds.add(id);

    const tags = element.tags ?? {};
    const name = extractName(tags) ?? fallbackTowerName(tags);
    if (name === null) {
      stats.skipNoName += 1;
      continue;
    }

    const center = elementCenter(element);
    if (center === null || !Number.isFinite(center.lat) || !Number.isFinite(center.lon)) {
      stats.skipNoCenter += 1;
      continue;
    }
    if (!isInsideCity(center)) {
      stats.skipOutsideBbox += 1;
      continue;
    }

    const height = parseHeight(tags.height);
    const classification = classify(tags, element.type, name, height);
    if (classification === null) {
      const isBridge =
        tags.man_made === "bridge" || (tags.bridge !== undefined && tags.bridge !== "no");
      if (isBridge) stats.skipRoadBridge += 1;
      else if (tags.building !== undefined) stats.skipSmallBuilding += 1;
      else stats.skipUnclassified += 1;
      continue;
    }

    const landmark: Landmark = {
      id,
      name,
      type: classification.type,
      lat: round(center.lat, COORD_DECIMALS),
      lon: round(center.lon, COORD_DECIMALS),
      prominence: computeProminence(
        tags,
        classification.type,
        classification.baseProminence,
        height,
      ),
    };
    collected.push({
      landmark,
      normalizedName: normalizeName(name),
      wikidata: tags.wikidata ?? null,
      bridgeKey: classification.type === "bridge" ? bridgeKeyFor(name) : null,
    });
  }

  // OSM splits a flyover into many ways; merge them into one landmark at their mean centre.
  const { candidates, mergedAway } = collapseBridgeCandidates(collected);
  stats.mergedBridgeSplitWays = mergedAway;
  stats.keptCandidates = candidates.length;

  // Dedupe: keep the highest-prominence candidate; drop same-name features within
  // DEDUPE_RADIUS_M metres or sharing a wikidata ID (e.g. station node + station building).
  const ranked = [...candidates].sort((a, b) => {
    if (b.landmark.prominence !== a.landmark.prominence) {
      return b.landmark.prominence - a.landmark.prominence;
    }
    return a.landmark.id.localeCompare(b.landmark.id);
  });

  const kept: Candidate[] = [];
  for (const candidate of ranked) {
    const duplicate = kept.some((other) => {
      if (
        candidate.wikidata !== null &&
        other.wikidata !== null &&
        candidate.wikidata === other.wikidata
      ) {
        return true;
      }
      if (candidate.normalizedName !== other.normalizedName) return false;
      return (
        haversineMeters(
          { lat: candidate.landmark.lat, lon: candidate.landmark.lon },
          { lat: other.landmark.lat, lon: other.landmark.lon },
        ) <= DEDUPE_RADIUS_M
      );
    });
    if (duplicate) {
      stats.dedupedNearby += 1;
      continue;
    }
    kept.push(candidate);
  }

  const landmarks = kept
    .map((candidate) => candidate.landmark)
    .sort((a, b) => {
      if (b.prominence !== a.prominence) return b.prominence - a.prominence;
      const byName = a.name.localeCompare(b.name);
      if (byName !== 0) return byName;
      return a.id.localeCompare(b.id);
    });

  return { landmarks, stats };
}

/** Throws when the committed landmark file violates any invariant. */
function validateLandmarks(landmarks: Landmark[]): void {
  const errors: string[] = [];
  const ids = new Set<string>();
  const stableIdPattern = /^(node|way|relation)-\d+$/;

  landmarks.forEach((landmark, index) => {
    if (!stableIdPattern.test(landmark.id)) {
      errors.push(`[${index}] non-stable id "${landmark.id}"`);
    }
    if (ids.has(landmark.id)) {
      errors.push(`[${index}] duplicate id "${landmark.id}"`);
    }
    ids.add(landmark.id);

    if (landmark.name.trim().length === 0) {
      errors.push(`[${index}] empty name (${landmark.id})`);
    }
    if (!LANDMARK_TYPES.includes(landmark.type)) {
      errors.push(`[${index}] invalid type "${String(landmark.type)}" (${landmark.id})`);
    }
    if (!Number.isFinite(landmark.lat) || !Number.isFinite(landmark.lon)) {
      errors.push(`[${index}] non-finite coordinates (${landmark.id})`);
    } else if (!isInsideCity({ lat: landmark.lat, lon: landmark.lon })) {
      errors.push(`[${index}] coordinates outside Patna bbox (${landmark.id})`);
    }
    if (
      !Number.isFinite(landmark.prominence) ||
      landmark.prominence < 0 ||
      landmark.prominence > 1
    ) {
      errors.push(`[${index}] prominence out of [0,1] (${landmark.id})`);
    }
  });

  if (errors.length > 0) {
    throw new Error(`Landmark validation failed:\n  ${errors.slice(0, 20).join("\n  ")}`);
  }
}

function printTypeCounts(landmarks: Landmark[]): void {
  const counts = new Map<LandmarkType, number>();
  for (const landmark of landmarks) {
    counts.set(landmark.type, (counts.get(landmark.type) ?? 0) + 1);
  }
  console.log("\nCount by type:");
  for (const type of LANDMARK_TYPES) {
    const count = counts.get(type) ?? 0;
    if (count > 0) console.log(`  ${type.padEnd(18)} ${String(count).padStart(4)}`);
  }
  console.log(`  ${"TOTAL".padEnd(18)} ${String(landmarks.length).padStart(4)}`);
}

function printSamples(landmarks: Landmark[], limit = 10): void {
  console.log(`\n${limit} sample landmarks (top prominence):`);
  console.log("| id | name | type | lat | lon | prominence |");
  console.log("|---|---|---|---|---|---|");
  for (const landmark of landmarks.slice(0, limit)) {
    console.log(
      `| ${landmark.id} | ${landmark.name} | ${landmark.type} | ${landmark.lat} | ${landmark.lon} | ${landmark.prominence} |`,
    );
  }
}

function printLadderAt(label: string, point: LatLon, landmarks: Landmark[]): void {
  const result = selectLandmarksForLadder(point, landmarks);
  console.log(
    `\n${label} (${point.lat.toFixed(4)}, ${point.lon.toFixed(4)}) — mode: ${result.mode}` +
      (result.mode === "generic" ? " (fewer than 3 landmarks; UI uses generic bands)" : ""),
  );
  if (result.items.length === 0) {
    console.log("  (no landmarks in any ladder band within 2 km)");
    return;
  }
  for (const item of result.items) {
    console.log(
      `  band ${item.bandIndex}  ${String(Math.round(item.distanceM)).padStart(5)} m  ` +
        `${item.landmark.type.padEnd(18)} ${item.landmark.name} [${item.landmark.id}] p=${item.landmark.prominence}`,
    );
  }
}

function printCoverage(landmarks: Landmark[]): void {
  const cells = buildGrid(CITY.bbox);
  let ladderCells = 0;
  for (const cell of cells) {
    if (selectLandmarksForLadder(cell.center, landmarks).mode === "landmark") ladderCells += 1;
  }
  const total = cells.length;
  const ladderPct = (100 * ladderCells) / total;
  const genericPct = 100 - ladderPct;
  console.log(
    `\nGrid coverage (${total} cells of the 24x24 grid over Patna bbox): ` +
      `${ladderPct.toFixed(1)}% get a landmark ladder (>= 3 landmarks), ` +
      `${genericPct.toFixed(1)}% fall back to generic bands.`,
  );
}

const SANITY_POINTS: Array<{ label: string; point: LatLon }> = [
  {
    label: "Dense centre (Gandhi Maidan / Fraser Road)",
    point: { lat: 25.615, lon: 85.14 },
  },
  {
    label: "Ganga riverside (Gandhi Ghat)",
    point: { lat: 25.63, lon: 85.172 },
  },
  {
    label: "South-west outskirt",
    point: { lat: 25.57, lon: 85.065 },
  },
];

async function main(): Promise<void> {
  const refresh = process.argv.includes("--refresh");
  const query = buildQuery();
  let rawText: string | null = null;

  if (!refresh) {
    try {
      rawText = await readFile(RAW_PATH, "utf8");
      console.log(`Using cached Overpass response: ${path.relative(ROOT, RAW_PATH)}`);
    } catch {
      rawText = null;
    }
  }

  if (rawText === null) {
    console.log(`Fetching Patna landmarks from Overpass (one request) at ${OVERPASS_ENDPOINT}`);
    rawText = await fetchOverpass(query);
    await mkdir(RAW_DIR, { recursive: true });
    await writeFile(RAW_PATH, rawText, "utf8");
    await writeFile(
      META_PATH,
      `${JSON.stringify(
        {
          endpoint: OVERPASS_ENDPOINT,
          query,
          fetchedAt: new Date().toISOString(),
          license: "OpenStreetMap contributors, ODbL 1.0",
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
  }

  const parsed = JSON.parse(rawText) as OverpassResponse;
  if (parsed.remark) throw new Error(`Cached Overpass response has a remark: ${parsed.remark}`);
  const elements = parsed.elements ?? [];
  console.log(
    `Overpass response: ${elements.length} elements; OSM data timestamp: ${parsed.osm3s?.timestamp_osm_base ?? "unknown"}`,
  );

  const { landmarks, stats } = processElements(elements);
  console.log(
    `Filtering: candidates=${stats.keptCandidates}, duplicate-id=${stats.skipDuplicateId}, ` +
      `no-name=${stats.skipNoName}, no-center=${stats.skipNoCenter}, outside-bbox=${stats.skipOutsideBbox}, ` +
      `road/rail bridge segments=${stats.skipRoadBridge}, small/ordinary-building=${stats.skipSmallBuilding}, ` +
      `unclassified=${stats.skipUnclassified}, merged bridge ways=${stats.mergedBridgeSplitWays}, ` +
      `deduped-nearby=${stats.dedupedNearby}`,
  );

  validateLandmarks(landmarks);

  await mkdir(path.dirname(OUT_PATH), { recursive: true });
  await writeFile(OUT_PATH, `${JSON.stringify(landmarks, null, 2)}\n`, "utf8");

  // Re-read what was written and validate the committed artifact itself.
  const written = JSON.parse(await readFile(OUT_PATH, "utf8")) as Landmark[];
  validateLandmarks(written);
  console.log(
    `\nWrote ${path.relative(ROOT, OUT_PATH)} (${written.length} landmarks, ${Buffer.byteLength(await readFile(OUT_PATH))} bytes).`,
  );
  console.log(
    "Validation passed: unique IDs, stable OSM IDs (node|way|relation)-<id>, non-empty names, coordinates inside bbox, prominence in [0,1].",
  );

  printTypeCounts(written);
  printSamples(written, 10);

  console.log("\nSanity-check ladders at 3 Patna points:");
  for (const { label, point } of SANITY_POINTS) {
    printLadderAt(label, point, written);
  }

  printCoverage(written);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
