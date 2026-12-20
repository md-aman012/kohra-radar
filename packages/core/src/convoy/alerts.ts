/**
 * Alert de-duplication and risk-level hysteresis to prevent alert spam and flicker.
 * Pure functions taking `nowMs` explicitly.
 */

import { ALERT_DEDUPE_WINDOW_MS, HYSTERESIS_RELEASE_MARGIN } from "./convoy-config.js";
import type { AlertDedupeState, AlertDecision, AlertRecord, RiskLevel } from "./convoy-types.js";
import { getTtcThresholds } from "./risk.js";

export const RISK_ORDER: Record<RiskLevel, number> = {
  none: 0,
  caution: 1,
  warning: 2,
  critical: 3,
};

export function createAlertDedupeState(): AlertDedupeState {
  return { entries: {} };
}

/**
 * Hysteresis filter for risk transitions:
 * - Escalations happen immediately.
 * - De-escalations require TTC to clear the previous level's threshold by
 *   HYSTERESIS_RELEASE_MARGIN (1.25x), or ttcS === null (no longer closing).
 */
export function applyRiskHysteresis(
  previousLevel: RiskLevel,
  candidateLevel: RiskLevel,
  ttcS: number | null,
  fogFactor: number = 0,
  releaseMargin: number = HYSTERESIS_RELEASE_MARGIN,
): RiskLevel {
  if (RISK_ORDER[candidateLevel] >= RISK_ORDER[previousLevel]) {
    return candidateLevel;
  }
  if (ttcS === null) {
    return candidateLevel;
  }

  const thresholds = getTtcThresholds(fogFactor);
  if (previousLevel === "critical" && ttcS < thresholds.criticalS * releaseMargin) {
    return "critical";
  }
  if (
    previousLevel === "warning" &&
    RISK_ORDER[candidateLevel] < RISK_ORDER.warning &&
    ttcS < thresholds.warningS * releaseMargin
  ) {
    return "warning";
  }
  if (
    previousLevel === "caution" &&
    candidateLevel === "none" &&
    ttcS < thresholds.cautionS * releaseMargin
  ) {
    return "caution";
  }
  return candidateLevel;
}

/**
 * Decide whether an alert for `key` at `level` should be emitted at `nowMs`.
 * Suppresses repeats of the same key within `windowMs` (default 20 s) unless
 * the risk level escalated strictly higher than the last emitted alert.
 */
export function evaluateAlertDedupe(
  state: AlertDedupeState,
  key: string,
  level: RiskLevel,
  nowMs: number,
  windowMs: number = ALERT_DEDUPE_WINDOW_MS,
): AlertDecision {
  // Prune expired records so state stays bounded.
  const entries: Record<string, AlertRecord> = {};
  for (const [k, rec] of Object.entries(state.entries)) {
    if (nowMs - rec.lastSentMs < windowMs) {
      entries[k] = rec;
    }
  }

  if (level === "none") {
    return {
      shouldSend: false,
      effectiveLevel: "none",
      reason: "no_risk",
      nextState: { entries },
    };
  }

  const existing = entries[key];
  if (existing !== undefined && RISK_ORDER[level] <= RISK_ORDER[existing.level]) {
    return {
      shouldSend: false,
      effectiveLevel: level,
      reason: "deduped",
      nextState: { entries },
    };
  }

  entries[key] = { level, lastSentMs: nowMs };
  return {
    shouldSend: true,
    effectiveLevel: level,
    reason: existing !== undefined ? "escalated" : "new_alert",
    nextState: { entries },
  };
}
