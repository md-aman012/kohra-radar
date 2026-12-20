/** Shared client-side message shapes for Convoy Guard WebSocket protocol. */

import type {
  ConfidenceLevel,
  HazardRecord,
  RiskAssessment,
  RiskLevel,
  Source,
  VehicleRelation,
  VisibilityCategory,
} from "@kohra/core";

export interface ConvoyNeighbour {
  vehicleId: string;
  lat: number;
  lon: number;
  speedMs: number;
  headingDeg: number;
  accuracyM: number;
  ageMs: number;
  source: Source;
  relative: {
    eastM: number;
    northM: number;
    distanceM: number;
    alongTrackM: number;
    crossTrackM: number;
    headingDiffDeg: number;
    closingSpeedMs: number;
    relation: VehicleRelation;
  };
  risk: RiskAssessment;
}

export interface ConvoyFogCell {
  cellIndex: number | null;
  available: boolean;
  source: Source;
  visibilityP10M: number | null;
  medianM?: number | null;
  confidence?: number | null;
  level: ConfidenceLevel | null;
  category: VisibilityCategory | null;
  reportCount: number;
  forecastUsed: boolean;
  fetchedAtMs: number | null;
  prior?: number[];
  posterior?: number[];
  binEdgesM?: number[];
}

export interface ConvoyStateMessage {
  action: "state";
  serverTs: number;
  vehicleId: string;
  neighbours: ConvoyNeighbour[];
  risks: Array<{
    vehicleId: string;
    level: RiskLevel;
    ttcS: number | null;
    gapM: number | null;
    reasons: string[];
  }>;
  fogCell: ConvoyFogCell | null;
  brakeDetected: boolean;
}

export interface ConvoyBrakeAlertMessage {
  action: "brake_alert";
  eventId: string;
  ts: number;
  brakingVehicleId: string;
  source: Source;
  distanceM: number;
  decelMps2: number;
  speedAfterMs: number;
}

export interface ConvoyHazardAlertMessage {
  action: "hazard_alert";
  hazard: HazardRecord;
  distanceM: number;
  etaS: number | null;
  reason: string;
}

export type ConvoyConnectionState =
  "idle" | "connecting" | "connected" | "reconnecting" | "offline";

export interface ActiveConvoyAlert {
  key: string;
  kind: "risk" | "brake" | "hazard";
  level: RiskLevel;
  title: string;
  detail: string;
  receivedAtMs: number;
  isSim: boolean;
}
