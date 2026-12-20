/**
 * Sudden-braking detection from 1 Hz GPS speed samples.
 * Applies a 3-sample median filter before computing deceleration to suppress
 * single-sample GPS spikes. Phone GPS speed is noisy: false positives and misses
 * are possible (accelerometer fusion is future work, not MVP).
 */

import {
  BRAKE_DEBOUNCE_MS,
  BRAKE_DECEL_THRESHOLD_MPS2,
  BRAKE_DROP_FRACTION,
  BRAKE_DROP_WINDOW_S,
  BRAKE_MAX_ACCURACY_M,
  BRAKE_MAX_DT_S,
  BRAKE_MEDIAN_WINDOW,
  BRAKE_MIN_CONSECUTIVE_SAMPLES,
  BRAKE_MIN_SPEED_MS,
} from "./convoy-config.js";
import type { BrakeDetectorState, BrakeEvent, SpeedSample } from "./convoy-types.js";

const MAX_RETAINED_SAMPLES = 12;

export function createBrakeDetectorState(): BrakeDetectorState {
  return {
    samples: [],
    consecutiveBrakeCount: 0,
    lastSmoothedSpeedMs: null,
    lastSmoothedTsMs: null,
    lastEventTsMs: null,
  };
}

/** Median of a non-empty finite numeric array (does not mutate input). */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? 0;
  }
  const low = sorted[mid - 1] ?? 0;
  const high = sorted[mid] ?? 0;
  return (low + high) / 2;
}

/**
 * Process one incoming speed sample for `vehicleId` and return updated state
 * plus an optional BrakeEvent. Pure: does not mutate `state`.
 */
export function updateBrakeDetector(
  state: BrakeDetectorState,
  vehicleId: string,
  sample: SpeedSample,
): { state: BrakeDetectorState; event: BrakeEvent | null } {
  // Ignore invalid, inaccurate, or low-speed samples.
  if (
    !Number.isFinite(sample.tsMs) ||
    !Number.isFinite(sample.speedMs) ||
    !Number.isFinite(sample.accuracyM) ||
    sample.accuracyM < 0 ||
    sample.accuracyM > BRAKE_MAX_ACCURACY_M ||
    sample.speedMs < BRAKE_MIN_SPEED_MS
  ) {
    return { state, event: null };
  }

  // Ignore out-of-order samples older than the latest retained timestamp.
  const prevSample = state.samples[state.samples.length - 1];
  if (prevSample !== undefined && sample.tsMs <= prevSample.tsMs) {
    return { state, event: null };
  }

  const samples = [...state.samples, sample].slice(-MAX_RETAINED_SAMPLES);

  // Wait until we have a full 3-sample median window to reject single spikes.
  if (samples.length < BRAKE_MEDIAN_WINDOW) {
    return {
      state: { ...state, samples },
      event: null,
    };
  }

  const windowSpeeds = samples.slice(-BRAKE_MEDIAN_WINDOW).map((s) => s.speedMs);
  const smoothedSpeedMs = median(windowSpeeds);
  const smoothedTsMs = sample.tsMs;

  let consecutiveBrakeCount = 0;
  let decelMps2 = 0;

  if (state.lastSmoothedSpeedMs !== null && state.lastSmoothedTsMs !== null) {
    const dtS = (smoothedTsMs - state.lastSmoothedTsMs) / 1000;
    if (dtS > 0 && dtS <= BRAKE_MAX_DT_S) {
      decelMps2 = (state.lastSmoothedSpeedMs - smoothedSpeedMs) / dtS;
      if (decelMps2 >= BRAKE_DECEL_THRESHOLD_MPS2) {
        consecutiveBrakeCount = state.consecutiveBrakeCount + 1;
      }
    }
  }

  // Evaluate 30% speed drop within BRAKE_DROP_WINDOW_S using smoothed history
  // (compare current smoothed speed against earliest eligible sample in window).
  const dropWindowMs = BRAKE_DROP_WINDOW_S * 1000;
  let refSpeedMs = state.lastSmoothedSpeedMs ?? smoothedSpeedMs;
  if (samples.length >= BRAKE_MEDIAN_WINDOW + 1) {
    for (let i = BRAKE_MEDIAN_WINDOW - 1; i < samples.length - 1; i++) {
      const candidate = samples[i];
      if (candidate === undefined) continue;
      if (smoothedTsMs - candidate.tsMs <= dropWindowMs) {
        const candidateSmoothed = median(
          samples.slice(i - BRAKE_MEDIAN_WINDOW + 1, i + 1).map((s) => s.speedMs),
        );
        if (candidateSmoothed > refSpeedMs) {
          refSpeedMs = candidateSmoothed;
        }
      }
    }
  }

  const dropFraction =
    refSpeedMs > 0 ? Math.max(0, (refSpeedMs - smoothedSpeedMs) / refSpeedMs) : 0;

  const debounced =
    state.lastEventTsMs !== null && smoothedTsMs - state.lastEventTsMs < BRAKE_DEBOUNCE_MS;

  const triggerDecel = consecutiveBrakeCount >= BRAKE_MIN_CONSECUTIVE_SAMPLES;
  const triggerDrop = dropFraction >= BRAKE_DROP_FRACTION;

  let event: BrakeEvent | null = null;
  let lastEventTsMs = state.lastEventTsMs;

  if (!debounced && (triggerDecel || triggerDrop)) {
    const trigger: BrakeEvent["trigger"] = triggerDecel ? "decel" : "speed_drop";
    event = {
      vehicleId,
      tsMs: smoothedTsMs,
      decelMps2: Math.max(0, decelMps2),
      speedBeforeMs: triggerDecel ? (state.lastSmoothedSpeedMs ?? refSpeedMs) : refSpeedMs,
      speedAfterMs: smoothedSpeedMs,
      dropFraction,
      trigger,
    };
    lastEventTsMs = smoothedTsMs;
  }

  return {
    state: {
      samples,
      consecutiveBrakeCount,
      lastSmoothedSpeedMs: smoothedSpeedMs,
      lastSmoothedTsMs: smoothedTsMs,
      lastEventTsMs,
    },
    event,
  };
}

/** Run the brake detector over a chronological sequence of speed samples. */
export function detectBrakesInSeries(
  vehicleId: string,
  samples: readonly SpeedSample[],
): BrakeEvent[] {
  let state = createBrakeDetectorState();
  const events: BrakeEvent[] = [];
  for (const sample of samples) {
    const result = updateBrakeDetector(state, vehicleId, sample);
    state = result.state;
    if (result.event !== null) {
      events.push(result.event);
    }
  }
  return events;
}
