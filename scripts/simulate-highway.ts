/**
 * Convoy Guard highway simulator (SIMULATED vehicles ONLY).
 *
 * Spawns 9 virtual vehicles (6 eastbound + 3 westbound oncoming) along the
 * cached Patna corridor polyline. Each vehicle opens a REAL WebSocket connection
 * to the deployed Convoy Guard API and sends `pos` messages at 1 Hz with
 * GPS-like noise. All simulated vehicles and hazards carry source="SIM".
 *
 * Usage:
 *   npm run simulate-highway -- --ws-url=wss://... --scenario=brake --fog=thick --table=<KohraTable>
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  buildCorridorMetric,
  clamp,
  createSeededRng,
  nextGaussian,
  PATNA_SIM_CORRIDOR,
  sampleCorridor,
  unprojectFromLocalMeters,
  type FusionReport,
  type LatLon,
} from "@kohra/core";
import { DynamoFogRepository } from "../services/api/src/lib/repository.js";
import { writeSimulatedReports } from "../services/api/src/lib/sim-store.js";
import { parseIntegerOption } from "./lib/sim-cli.js";

type SimScenario = "cruise" | "brake" | "hazard";
type FogMode = "none" | "thick" | "thin";

interface CorridorFile {
  id: string;
  name: string;
  dataSource: string;
  points: LatLon[];
}

interface SimVehicleDef {
  id: string;
  role: "ego" | "lead" | "traffic" | "oncoming";
  startDistM: number;
  baseSpeedMs: number;
  direction: 1 | -1;
  lateralOffsetM: number;
}

interface WsClientHandle {
  def: SimVehicleDef;
  ws: WebSocket;
  send: (payload: Record<string, unknown>) => void;
  close: () => Promise<void>;
}

const USAGE = `Simulate a Patna highway convoy over REAL WebSocket connections (SIM only).

Usage:
  npm run simulate-highway -- [options]

Options:
  --ws-url=<wss://...>     Deployed Convoy WebSocket URL (or CONVOY_WS_URL env)
  --scenario=brake         cruise | brake | hazard (default: brake)
  --fog=none               none | thick | thin (default: none; needs --table or TABLE_NAME)
  --table=<KohraTable>     Part 1 DynamoDB table for --fog SIM seeding (or TABLE_NAME env)
  --region=ap-south-1      AWS region for --fog seeding (default: ap-south-1)
  --seed=42                PRNG seed for reproducibility (default: 42)
  --duration-seconds=20    Run duration in seconds; 0 runs until Ctrl+C (default: 20)
  --gps-sigma-m=3.5        Horizontal GPS noise sigma in metres (default: 3.5)
  --speed-sigma-ms=0.35    Speed noise sigma in m/s (default: 0.35)
  --help                   Show this help

Safety: every vehicle, hazard and fog report carries source="SIM".`;

function loadCorridor(): { meta: string; points: readonly LatLon[] } {
  const path = resolve(process.cwd(), "data/corridor/patna-corridor.json");
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as CorridorFile;
    if (Array.isArray(parsed.points) && parsed.points.length >= 2) {
      return { meta: `${parsed.name} [${parsed.dataSource}]`, points: parsed.points };
    }
  } catch {
    // Fall back to built-in constant.
  }
  return { meta: "PATNA_SIM_CORRIDOR [fallback-synthetic]", points: PATNA_SIM_CORRIDOR };
}

function createVehicles(scenario: SimScenario): SimVehicleDef[] {
  const egoSpeed = scenario === "brake" ? 25 : 20;
  const leadGap = scenario === "brake" ? 130 : 160;
  return [
    {
      id: "sim-ego-0",
      role: "ego",
      startDistM: 1200,
      baseSpeedMs: egoSpeed,
      direction: 1,
      lateralOffsetM: 0,
    },
    {
      id: "sim-lead-1",
      role: "lead",
      startDistM: 1200 + leadGap,
      baseSpeedMs: egoSpeed,
      direction: 1,
      lateralOffsetM: 0,
    },
    {
      id: "sim-car-2",
      role: "traffic",
      startDistM: 900,
      baseSpeedMs: 19,
      direction: 1,
      lateralOffsetM: 2,
    },
    {
      id: "sim-car-3",
      role: "traffic",
      startDistM: 1650,
      baseSpeedMs: 21,
      direction: 1,
      lateralOffsetM: -1,
    },
    {
      id: "sim-car-4",
      role: "traffic",
      startDistM: 2050,
      baseSpeedMs: 18,
      direction: 1,
      lateralOffsetM: 1,
    },
    {
      id: "sim-car-5",
      role: "traffic",
      startDistM: 2450,
      baseSpeedMs: 22,
      direction: 1,
      lateralOffsetM: 0,
    },
    {
      id: "sim-onc-6",
      role: "oncoming",
      startDistM: 1850,
      baseSpeedMs: 20,
      direction: -1,
      lateralOffsetM: 10,
    },
    {
      id: "sim-onc-7",
      role: "oncoming",
      startDistM: 2250,
      baseSpeedMs: 19,
      direction: -1,
      lateralOffsetM: 10,
    },
    {
      id: "sim-onc-8",
      role: "oncoming",
      startDistM: 1450,
      baseSpeedMs: 21,
      direction: -1,
      lateralOffsetM: 10,
    },
  ];
}

function buildFogSeedReports(
  points: readonly LatLon[],
  mode: Exclude<FogMode, "none">,
  nowMs: number,
  seed: number,
): FusionReport[] {
  const minM = mode === "thick" ? 50 : 1500;
  const maxM = mode === "thick" ? 100 : 3000;
  const reports: FusionReport[] = [];
  // Drop several fresh SIM reports along the corridor so every nearby cell shifts sharply.
  for (let i = 0; i < points.length; i++) {
    const pt = points[i]!;
    for (let j = 0; j < 4; j++) {
      reports.push({
        id: `sim-fog-${mode}-${seed}-${i}-${j}`,
        lat: pt.lat,
        lon: pt.lon,
        accuracyM: 12,
        mode: "generic",
        minM,
        maxM,
        observedAtMs: nowMs - j * 30_000,
        source: "SIM",
      });
    }
  }
  return reports;
}

function openVehicleSocket(
  wsUrl: string,
  def: SimVehicleDef,
  onMessage: (msg: Record<string, unknown>) => void,
): Promise<WsClientHandle> {
  return new Promise((resolvePromise, rejectPromise) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      ws.close();
      rejectPromise(new Error(`Timeout connecting ${def.id}`));
    }, 10_000);

    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolvePromise({
        def,
        ws,
        send(payload) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(payload));
          }
        },
        close() {
          return new Promise((res) => {
            if (ws.readyState === WebSocket.CLOSED) return res();
            ws.addEventListener("close", () => res(), { once: true });
            ws.close();
          });
        },
      });
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      rejectPromise(new Error(`WebSocket error connecting ${def.id}`));
    });
    ws.addEventListener("message", (evt) => {
      try {
        const parsed = JSON.parse(String(evt.data)) as Record<string, unknown>;
        onMessage(parsed);
      } catch {
        // Ignore non-JSON frames.
      }
    });
  });
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      "ws-url": { type: "string" },
      scenario: { type: "string", default: "brake" },
      fog: { type: "string", default: "none" },
      table: { type: "string" },
      region: { type: "string", default: "ap-south-1" },
      seed: { type: "string", default: "42" },
      "duration-seconds": { type: "string", default: "20" },
      "gps-sigma-m": { type: "string", default: "3.5" },
      "speed-sigma-ms": { type: "string", default: "0.35" },
      help: { type: "boolean", short: "h", default: false },
    },
    strict: true,
    allowPositionals: false,
  });

  if (values.help === true) {
    console.log(USAGE);
    return;
  }

  const wsUrl = values["ws-url"] ?? process.env.CONVOY_WS_URL;
  if (!wsUrl || (!wsUrl.startsWith("wss://") && !wsUrl.startsWith("ws://"))) {
    throw new Error("Provide --ws-url=wss://... or set CONVOY_WS_URL");
  }

  const scenario = values.scenario as SimScenario;
  if (scenario !== "cruise" && scenario !== "brake" && scenario !== "hazard") {
    throw new Error(`--scenario must be cruise, brake, or hazard (got "${values.scenario}")`);
  }

  const fogMode = values.fog as FogMode;
  if (fogMode !== "none" && fogMode !== "thick" && fogMode !== "thin") {
    throw new Error(`--fog must be none, thick, or thin (got "${values.fog}")`);
  }

  const seed = parseIntegerOption(values.seed ?? "42", "seed", 0, 2_147_483_647);
  const durationS = parseIntegerOption(
    values["duration-seconds"] ?? "20",
    "duration-seconds",
    0,
    600,
  );
  const gpsSigmaM = Number(values["gps-sigma-m"] ?? "3.5");
  const speedSigmaMs = Number(values["speed-sigma-ms"] ?? "0.35");
  const region = values.region ?? "ap-south-1";

  const { meta, points } = loadCorridor();
  const corridor = buildCorridorMetric(points);
  const rng = createSeededRng(seed);

  console.log(`Convoy Guard simulate-highway (SIMULATED vehicles, source="SIM")`);
  console.log(`Corridor: ${meta} (${Math.round(corridor.totalLengthM)} m)`);
  console.log(`Scenario: ${scenario} | Fog: ${fogMode} | Seed: ${seed} | Duration: ${durationS}s`);

  if (fogMode !== "none") {
    const tableName = values.table ?? process.env.TABLE_NAME;
    if (!tableName) {
      throw new Error("--fog thick|thin requires --table=<KohraTable> or TABLE_NAME env");
    }
    process.env.AWS_REGION = region;
    const fogRepo = new DynamoFogRepository(tableName);
    const reports = buildFogSeedReports(points, fogMode, Date.now(), seed);
    const written = await writeSimulatedReports(fogRepo, reports, Date.now());
    console.log(`Seeded ${written} SIM fog reports (${fogMode}) into ${tableName} (pk=REPORT#SIM)`);
  }

  const defs = createVehicles(scenario);
  const distById = new Map<string, number>(defs.map((d) => [d.id, d.startDistM]));
  const speedById = new Map<string, number>(defs.map((d) => [d.id, d.baseSpeedMs]));

  let egoBrakeAlerts = 0;
  let egoHazardAlerts = 0;
  let egoMaxRisk = "none";
  let egoLastFogP10: number | null = null;
  let egoNeighbourMax = 0;
  const riskOrder: Record<string, number> = { none: 0, caution: 1, warning: 2, critical: 3 };

  const clients = await Promise.all(
    defs.map((def) =>
      openVehicleSocket(wsUrl, def, (msg) => {
        if (def.role !== "ego") return;
        const action = String(msg.action ?? "");
        if (action === "state") {
          const neighbours = (msg.neighbours as unknown[]) ?? [];
          if (neighbours.length > egoNeighbourMax) egoNeighbourMax = neighbours.length;
          const fogCell = msg.fogCell as { visibilityP10M?: number | null } | undefined;
          if (fogCell && typeof fogCell.visibilityP10M === "number") {
            egoLastFogP10 = fogCell.visibilityP10M;
          }
          const risks = (msg.risks as Array<{ level?: string; ttcS?: number | null }>) ?? [];
          for (const r of risks) {
            const lvl = r.level ?? "none";
            if ((riskOrder[lvl] ?? 0) > (riskOrder[egoMaxRisk] ?? 0)) {
              egoMaxRisk = lvl;
            }
          }
        } else if (action === "brake_alert") {
          egoBrakeAlerts++;
          console.log(
            `  [EGO brake_alert] braker=${msg.brakingVehicleId} dist=${msg.distanceM}m decel=${msg.decelMps2}m/s^2`,
          );
        } else if (action === "hazard_alert") {
          egoHazardAlerts++;
          const hz = msg.hazard as { type?: string } | undefined;
          console.log(
            `  [EGO hazard_alert] type=${hz?.type} dist=${msg.distanceM}m eta=${msg.etaS}s`,
          );
        }
      }),
    ),
  );

  console.log(`Opened ${clients.length} real WebSocket connections.`);

  let stopped = false;
  const onStop = () => {
    stopped = true;
  };
  process.on("SIGINT", onStop);
  process.on("SIGTERM", onStop);

  let hazardSent = false;
  let tick = 0;

  try {
    while (!stopped && (durationS === 0 || tick < durationS)) {
      const tickStart = Date.now();

      for (const client of clients) {
        const { def } = client;
        let trueSpeed = speedById.get(def.id) ?? def.baseSpeedMs;

        if (scenario === "brake" && def.role === "lead") {
          // 5 s cruise warmup so 3-sample median buffer fills, then brake 25 -> 0 m/s in 4 s.
          if (tick >= 5 && tick < 9) {
            trueSpeed = Math.max(0, trueSpeed - 6.25);
          } else if (tick >= 9) {
            trueSpeed = 0;
          }
        }
        speedById.set(def.id, trueSpeed);

        const prevDist = distById.get(def.id) ?? def.startDistM;
        const nextDist = prevDist + def.direction * trueSpeed;
        distById.set(def.id, nextDist);

        const sample = sampleCorridor(corridor, nextDist, def.direction);
        // Apply lateral lane offset perpendicular to forward heading plus GPS noise.
        const perpRad = ((sample.headingDeg + 90) * Math.PI) / 180;
        const noisy = unprojectFromLocalMeters(
          {
            eastM: def.lateralOffsetM * Math.sin(perpRad) + nextGaussian(rng) * gpsSigmaM,
            northM: def.lateralOffsetM * Math.cos(perpRad) + nextGaussian(rng) * gpsSigmaM,
          },
          sample,
        );
        const noisySpeed = clamp(trueSpeed + nextGaussian(rng) * speedSigmaMs, 0, 70);

        client.send({
          action: "pos",
          vehicleId: def.id,
          lat: noisy.lat,
          lon: noisy.lon,
          speedMs: noisySpeed,
          headingDeg: sample.headingDeg,
          accuracyM: clamp(Math.abs(nextGaussian(rng)) * 4 + 4, 2, 35),
          source: "SIM",
        });

        // In hazard scenario, drop a stopped vehicle after the gentle bend (~280 m ahead of ego).
        if (scenario === "hazard" && !hazardSent && tick === 4 && def.role === "ego") {
          hazardSent = true;
          const hzPos = sampleCorridor(corridor, nextDist + 420, 1);
          client.send({
            action: "hazard",
            id: `sim-hz-${seed}`,
            type: "stopped_vehicle",
            lat: hzPos.lat,
            lon: hzPos.lon,
            source: "SIM",
          });
          console.log(`  [t=${tick}s] Reported SIM stopped_vehicle ~420 m ahead of ego.`);
        }
      }

      if (tick % 5 === 0 || (scenario === "brake" && tick >= 5 && tick <= 12)) {
        const leadSpd = speedById.get("sim-lead-1")?.toFixed(1) ?? "?";
        const gap = Math.round(
          (distById.get("sim-lead-1") ?? 0) - (distById.get("sim-ego-0") ?? 0),
        );
        console.log(
          `[t=${String(tick).padStart(2, "0")}s] leadSpeed=${leadSpd}m/s gap=${gap}m egoMaxRisk=${egoMaxRisk} visP10=${egoLastFogP10 ?? "unknown"}`,
        );
      }

      tick++;
      const elapsed = Date.now() - tickStart;
      const waitMs = Math.max(50, 1000 - elapsed);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  } finally {
    process.off("SIGINT", onStop);
    process.off("SIGTERM", onStop);
    await Promise.all(clients.map((c) => c.close()));
  }

  console.log("\nSummary (SIMULATED):");
  console.log(`  ticks=${tick} vehicles=${clients.length} maxEgoNeighbours=${egoNeighbourMax}`);
  console.log(`  egoMaxRisk=${egoMaxRisk} egoFogP10M=${egoLastFogP10 ?? "unknown"}`);
  console.log(`  egoBrakeAlerts=${egoBrakeAlerts} egoHazardAlerts=${egoHazardAlerts}`);
}

main().catch((err: unknown) => {
  console.error(`simulate-highway failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
