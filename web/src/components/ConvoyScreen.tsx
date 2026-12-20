/**
 * Convoy Guard screen (Part 2):
 * - First-run safety acknowledgement (required before radar starts)
 * - Top status strip (connection, GPS accuracy, fog p10 visibility + confidence, voice toggle)
 * - Alert banner with plain-language reason + spoken Web Speech alerts & vibration
 * - Heading-up 2D radar canvas
 * - One-tap hazard reporting buttons with 5 s undo toast
 * - "Join simulated highway" demo mode playing along PATNA_SIM_CORRIDOR
 * - Collapsible debug panel (latency, neighbour count, last message, rotating ID)
 * - Honest limitations note
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildCorridorMetric,
  CITY,
  CONVOY_REGION_BBOX,
  isInsideBbox,
  PATNA_SIM_CORRIDOR,
  RISK_ORDER,
  sampleCorridor,
  type HazardRecord,
  type HazardType,
  type Source,
} from "@kohra/core";
import { useConvoySocket } from "../hooks/useConvoySocket.js";
import { useVoiceAlerts } from "../hooks/useVoiceAlerts.js";
import { confidenceLabel } from "../i18n.js";
import { useI18n } from "../i18n-context.js";
import {
  ensureRotatingVehicleId,
  formatRadarSpeedKmh,
  type RotatingVehicleId,
} from "../lib/convoy-client.js";
import type {
  ActiveConvoyAlert,
  ConvoyBrakeAlertMessage,
  ConvoyFogCell,
  ConvoyHazardAlertMessage,
  ConvoyNeighbour,
  ConvoyStateMessage,
} from "../lib/convoy-types.js";
import { formatDistance, formatVisibility } from "../lib/format.js";
import { ConvoyRadarCanvas } from "./ConvoyRadarCanvas.js";
import { FusionChart } from "./FusionChart.js";

const CORRIDOR = buildCorridorMetric(PATNA_SIM_CORRIDOR);
const SAFETY_KEY = "kohra.convoy.safetyAccepted.v1";

interface PendingHazard {
  type: HazardType;
  secondsLeft: number;
  lat: number;
  lon: number;
  headingDeg: number;
  source: Source;
}

export interface ConvoyScreenProps {
  apiUrl: string | null;
  wsUrl: string | null;
  online: boolean;
}

export function ConvoyScreen({ apiUrl, wsUrl, online }: ConvoyScreenProps) {
  const { lang, t, units } = useI18n();

  const [safetyAccepted, setSafetyAccepted] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem(SAFETY_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [demoMode, setDemoMode] = useState(false);
  const [debugOpen, setDebugOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const [egoPos, setEgoPos] = useState({
    lat: CITY.center.lat,
    lon: CITY.center.lon,
    speedMs: 0,
    headingDeg: 90,
    accuracyM: 0,
    hasFix: false,
  });
  const [gpsStatus, setGpsStatus] = useState<"waiting" | "ok" | "denied" | "outside">("waiting");
  const [neighbours, setNeighbours] = useState<ConvoyNeighbour[]>([]);
  const [fogCell, setFogCell] = useState<ConvoyFogCell | null>(null);
  const [hazards, setHazards] = useState<HazardRecord[]>([]);
  const [activeAlert, setActiveAlert] = useState<ActiveConvoyAlert | null>(null);
  const [pushAlert, setPushAlert] = useState<ActiveConvoyAlert | null>(null);
  const [pendingHazard, setPendingHazard] = useState<PendingHazard | null>(null);
  const [hazardToast, setHazardToast] = useState<string | null>(null);

  const vehicleIdRef = useRef<RotatingVehicleId | null>(null);
  const demoDistRef = useRef<number>(1200);
  const egoRef = useRef(egoPos);
  egoRef.current = egoPos;

  const { announce } = useVoiceAlerts(voiceEnabled, lang);

  const acceptSafety = useCallback(() => {
    setSafetyAccepted(true);
    try {
      window.sessionStorage.setItem(SAFETY_KEY, "1");
    } catch {
      // Ignore blocked sessionStorage.
    }
  }, []);

  const currentVehicleId = useCallback((): string => {
    const prefix = demoMode ? "sim-web" : "veh";
    const next = ensureRotatingVehicleId(vehicleIdRef.current, Date.now(), prefix);
    vehicleIdRef.current = next;
    return next.id;
  }, [demoMode]);

  const handleState = useCallback(
    (msg: ConvoyStateMessage) => {
      setNeighbours(msg.neighbours);
      setFogCell(msg.fogCell);

      // Find highest-risk neighbour alert.
      let topRisk: {
        vehicleId: string;
        level: "caution" | "warning" | "critical";
        ttcS: number | null;
        gapM: number | null;
        reasons: string[];
        isSim: boolean;
      } | null = null;
      for (const r of msg.risks) {
        if (r.level === "none") continue;
        if (topRisk === null || RISK_ORDER[r.level] > RISK_ORDER[topRisk.level]) {
          const match = msg.neighbours.find((n) => n.vehicleId === r.vehicleId);
          topRisk = {
            vehicleId: r.vehicleId,
            level: r.level,
            ttcS: r.ttcS,
            gapM: r.gapM,
            reasons: r.reasons,
            isSim: match?.source === "SIM",
          };
        }
      }

      if (topRisk !== null) {
        const levelLabel = t(`convoyRisk_${topRisk.level}`);
        const detail = topRisk.reasons[0] ?? "";
        const next: ActiveConvoyAlert = {
          key: `risk:${topRisk.vehicleId}:${topRisk.level}`,
          kind: "risk",
          level: topRisk.level,
          title: t("convoyAlertRiskTitle", { level: levelLabel }),
          detail,
          receivedAtMs: Date.now(),
          isSim: topRisk.isSim,
        };
        setActiveAlert(next);
        if (topRisk.level === "warning" || topRisk.level === "critical") {
          announce(next.key, `${next.title}. ${next.detail}`, topRisk.level);
        }
      } else {
        setActiveAlert(null);
      }
    },
    [announce, t],
  );

  const handleBrakeAlert = useCallback(
    (msg: ConvoyBrakeAlertMessage) => {
      const next: ActiveConvoyAlert = {
        key: `brake:${msg.brakingVehicleId}`,
        kind: "brake",
        level: "critical",
        title: t("convoyAlertBrakeTitle"),
        detail: t("convoyAlertBrakeBody", {
          d: msg.distanceM,
          decel: msg.decelMps2.toFixed(1),
        }),
        receivedAtMs: Date.now(),
        isSim: msg.source === "SIM",
      };
      setPushAlert(next);
      announce(next.key, `${next.title} ${next.detail}`, "critical");
    },
    [announce, t],
  );

  const handleHazardAlert = useCallback(
    (msg: ConvoyHazardAlertMessage) => {
      setHazards((prev) => {
        if (prev.some((h) => h.id === msg.hazard.id)) return prev;
        return [...prev, msg.hazard];
      });
      const typeLabel = t(`convoyHazard_${msg.hazard.type}`);
      const next: ActiveConvoyAlert = {
        key: `hazard:${msg.hazard.id}`,
        kind: "hazard",
        level: "warning",
        title: t("convoyAlertHazardTitle", { type: typeLabel }),
        detail: t("convoyAlertHazardBody", {
          type: typeLabel,
          d: msg.distanceM,
          eta: msg.etaS ?? "?",
        }),
        receivedAtMs: Date.now(),
        isSim: msg.hazard.source === "SIM",
      };
      setPushAlert(next);
      announce(next.key, `${next.title} ${next.detail}`, "warning");
    },
    [announce, t],
  );

  const socket = useConvoySocket({
    wsUrl,
    enabled: safetyAccepted && wsUrl !== null,
    online,
    onState: handleState,
    onBrakeAlert: handleBrakeAlert,
    onHazardAlert: handleHazardAlert,
  });

  // Clear push alerts automatically after 12 seconds.
  useEffect(() => {
    if (!pushAlert) return;
    const id = window.setTimeout(() => setPushAlert(null), 12_000);
    return () => window.clearTimeout(id);
  }, [pushAlert]);

  // Reset rotating ID when switching between LIVE and demo mode.
  useEffect(() => {
    vehicleIdRef.current = null;
    setNeighbours([]);
    setActiveAlert(null);
    setPushAlert(null);
  }, [demoMode]);

  // Load active hazards once from HTTP API when radar starts.
  useEffect(() => {
    if (!safetyAccepted || !apiUrl || !online) return;
    let cancelled = false;
    fetch(`${apiUrl}/v1/hazards?lat=${CITY.center.lat}&lon=${CITY.center.lon}&radiusM=5000`, {
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { hazards?: HazardRecord[] } | null) => {
        if (!cancelled && j?.hazards) {
          setHazards(j.hazards);
        }
      })
      .catch(() => {
        // Ignore initial HTTP hazard load error; WS pushes still work.
      });
    return () => {
      cancelled = true;
    };
  }, [safetyAccepted, apiUrl, online]);

  // Real GPS watch (when not in demo mode).
  useEffect(() => {
    if (!safetyAccepted || demoMode || !socket.pageVisible) return;
    if (!("geolocation" in navigator)) {
      setGpsStatus("denied");
      return;
    }
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, speed, heading, accuracy } = pos.coords;
        if (!isInsideBbox({ lat: latitude, lon: longitude }, CONVOY_REGION_BBOX)) {
          setGpsStatus("outside");
          return;
        }
        setGpsStatus("ok");
        setEgoPos({
          lat: latitude,
          lon: longitude,
          speedMs: speed !== null && Number.isFinite(speed) && speed >= 0 ? speed : 0,
          headingDeg:
            heading !== null && Number.isFinite(heading) && heading >= 0 && heading < 360
              ? heading
              : egoRef.current.headingDeg,
          accuracyM: Number.isFinite(accuracy) ? accuracy : 20,
          hasFix: true,
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) setGpsStatus("denied");
        else setGpsStatus("waiting");
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 8000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [safetyAccepted, demoMode, socket.pageVisible]);

  // 1 Hz position sender (real GPS or simulated highway demo mode).
  useEffect(() => {
    if (!safetyAccepted || socket.connectionState !== "connected" || !socket.pageVisible) return;
    const id = window.setInterval(() => {
      if (demoMode) {
        demoDistRef.current += 20;
        const sample = sampleCorridor(CORRIDOR, demoDistRef.current, 1);
        setGpsStatus("ok");
        setEgoPos({
          lat: sample.lat,
          lon: sample.lon,
          speedMs: 20,
          headingDeg: sample.headingDeg,
          accuracyM: 4,
          hasFix: true,
        });
        socket.sendJson({
          action: "pos",
          vehicleId: currentVehicleId(),
          lat: sample.lat,
          lon: sample.lon,
          speedMs: 20,
          headingDeg: sample.headingDeg,
          accuracyM: 4,
          source: "SIM",
        });
      } else {
        const cur = egoRef.current;
        if (!cur.hasFix || gpsStatus !== "ok") return;
        socket.sendJson({
          action: "pos",
          vehicleId: currentVehicleId(),
          lat: cur.lat,
          lon: cur.lon,
          speedMs: cur.speedMs,
          headingDeg: cur.headingDeg,
          accuracyM: cur.accuracyM,
          source: "LIVE",
        });
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [
    safetyAccepted,
    demoMode,
    gpsStatus,
    socket.connectionState,
    socket.pageVisible,
    socket,
    currentVehicleId,
  ]);

  // 5-second undo countdown before actually sending a reported hazard.
  useEffect(() => {
    if (!pendingHazard) return;
    if (pendingHazard.secondsLeft <= 0) {
      socket.sendJson({
        action: "hazard",
        type: pendingHazard.type,
        lat: pendingHazard.lat,
        lon: pendingHazard.lon,
        headingDeg: pendingHazard.headingDeg,
        source: pendingHazard.source,
      });
      const label = t(`convoyHazard_${pendingHazard.type}`);
      setHazardToast(t("convoyHazardSent", { type: label }));
      setPendingHazard(null);
      window.setTimeout(() => setHazardToast(null), 4000);
      return;
    }
    const timer = window.setTimeout(() => {
      setPendingHazard((prev) => (prev ? { ...prev, secondsLeft: prev.secondsLeft - 1 } : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [pendingHazard, socket, t]);

  const queueHazard = useCallback(
    (type: HazardType) => {
      const cur = egoRef.current;
      const source: Source = demoMode ? "SIM" : "LIVE";
      setPendingHazard({
        type,
        secondsLeft: 5,
        lat: cur.lat,
        lon: cur.lon,
        headingDeg: cur.headingDeg,
        source,
      });
    },
    [demoMode],
  );

  const displayedAlert = useMemo<ActiveConvoyAlert | null>(() => {
    if (pushAlert && activeAlert) {
      return RISK_ORDER[pushAlert.level] >= RISK_ORDER[activeAlert.level] ? pushAlert : activeAlert;
    }
    return pushAlert ?? activeAlert;
  }, [pushAlert, activeAlert]);

  const connLabel =
    socket.connectionState === "connected"
      ? t("convoyConnConnected")
      : socket.connectionState === "connecting"
        ? t("convoyConnConnecting")
        : socket.connectionState === "reconnecting"
          ? t("convoyConnReconnecting")
          : socket.connectionState === "offline"
            ? t("convoyConnOffline")
            : t("convoyConnIdle");

  const gpsText =
    gpsStatus === "denied"
      ? t("convoyGpsDenied")
      : gpsStatus === "outside"
        ? t("convoyGpsOutside")
        : egoPos.hasFix
          ? t("convoyGpsLabel", { acc: formatDistance(egoPos.accuracyM) })
          : t("convoyGpsWaiting");

  const fogText =
    fogCell?.available && fogCell.visibilityP10M !== null
      ? `${t("convoyFogLabel", { vis: formatVisibility(fogCell.visibilityP10M, units) })}${
          fogCell.level ? ` (${confidenceLabel(lang, fogCell.level)})` : ""
        }`
      : t("convoyFogUnknown");

  const topRiskNeighbour = useMemo<ConvoyNeighbour | null>(() => {
    let best: ConvoyNeighbour | null = null;
    for (const n of neighbours) {
      if (n.risk.level === "none") continue;
      if (best === null || RISK_ORDER[n.risk.level] > RISK_ORDER[best.risk.level]) {
        best = n;
      }
    }
    return best;
  }, [neighbours]);

  if (!wsUrl) {
    return (
      <section className="convoy-screen">
        <div className="state-wrap">
          <div className="state-card" role="alert">
            <div className="state-mark" aria-hidden="true">
              !
            </div>
            <h2>{t("convoyNotConfiguredTitle")}</h2>
            <p>{t("convoyNotConfiguredBody")}</p>
          </div>
        </div>
      </section>
    );
  }

  if (!safetyAccepted) {
    return (
      <section className="convoy-screen convoy-safety-wrap">
        <div className="convoy-safety-card" role="dialog" aria-modal="true">
          <div className="convoy-safety-icon" aria-hidden="true">
            !
          </div>
          <h2>{t("convoySafetyTitle")}</h2>
          <p className="convoy-safety-body">{t("convoySafetyBody")}</p>
          <p className="convoy-safety-limits">{t("convoyLimitations")}</p>
          <button type="button" className="primary convoy-safety-btn" onClick={acceptSafety}>
            {t("convoySafetyAccept")}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="convoy-screen">
      <div className="convoy-status-strip">
        <span className={`convoy-pill convoy-conn-${socket.connectionState}`}>{connLabel}</span>
        {demoMode ? (
          <span className="convoy-pill convoy-pill-sim">{t("convoyDemoBadge")}</span>
        ) : null}
        <span className="convoy-pill">{gpsText}</span>
        <span className="convoy-pill">{fogText}</span>
        <button
          type="button"
          className={`convoy-pill-btn ${voiceEnabled ? "is-on" : ""}`}
          onClick={() => setVoiceEnabled((v) => !v)}
          aria-pressed={voiceEnabled}
        >
          {voiceEnabled ? t("convoyVoiceOn") : t("convoyVoiceOff")}
        </button>
      </div>

      {!socket.pageVisible ? (
        <div className="banner banner-info">{t("convoyPausedBanner")}</div>
      ) : null}

      <div
        className={`convoy-alert-banner level-${displayedAlert?.level ?? "none"}`}
        role="alert"
        aria-live="assertive"
      >
        {displayedAlert ? (
          <>
            <div className="convoy-alert-title">
              <span>{displayedAlert.title}</span>
              {displayedAlert.isSim ? <span className="convoy-sim-chip">SIM</span> : null}
            </div>
            <p className="convoy-alert-detail">{displayedAlert.detail}</p>
          </>
        ) : (
          <div className="convoy-alert-clear">{t("convoyNoAlert")}</div>
        )}
      </div>

      <div className="convoy-radar-wrap">
        <ConvoyRadarCanvas
          egoLat={egoPos.lat}
          egoLon={egoPos.lon}
          egoHeadingDeg={egoPos.headingDeg}
          neighbours={neighbours}
          hazards={hazards}
          ariaLabel={t("convoyRadarAria")}
        />
        <div className="convoy-speed-chip">{formatRadarSpeedKmh(egoPos.speedMs)}</div>
      </div>

      {pendingHazard ? (
        <div className="convoy-toast" role="status">
          <span>
            {t("convoyHazardPending", {
              type: t(`convoyHazard_${pendingHazard.type}`),
              s: pendingHazard.secondsLeft,
            })}
          </span>
          <button type="button" className="convoy-undo-btn" onClick={() => setPendingHazard(null)}>
            {t("convoyUndo")}
          </button>
        </div>
      ) : hazardToast ? (
        <div className="convoy-toast convoy-toast-sent" role="status">
          {hazardToast}
        </div>
      ) : null}

      <div className="convoy-controls">
        <p className="convoy-controls-label">{t("convoyHazardSection")}</p>
        <div className="convoy-hazard-row">
          <button
            type="button"
            className="convoy-hazard-btn"
            onClick={() => queueHazard("stopped_vehicle")}
          >
            {t("convoyHazard_stopped_vehicle")}
          </button>
          <button
            type="button"
            className="convoy-hazard-btn"
            onClick={() => queueHazard("accident")}
          >
            {t("convoyHazard_accident")}
          </button>
          <button
            type="button"
            className="convoy-hazard-btn"
            onClick={() => queueHazard("obstruction")}
          >
            {t("convoyHazard_obstruction")}
          </button>
        </div>

        <div className="convoy-utility-row">
          <button
            type="button"
            className={demoMode ? "convoy-demo-btn is-active" : "convoy-demo-btn"}
            onClick={() => setDemoMode((v) => !v)}
          >
            {demoMode ? t("convoyDemoStop") : t("convoyDemoStart")}
          </button>
          <button
            type="button"
            className="convoy-debug-btn"
            onClick={() => setDetailsOpen((v) => !v)}
            aria-expanded={detailsOpen}
          >
            {t("convoyWhyToggle")}
          </button>
          <button
            type="button"
            className="convoy-debug-btn"
            onClick={() => setDebugOpen((v) => !v)}
            aria-expanded={debugOpen}
          >
            {t("convoyDebugToggle")}
          </button>
        </div>

        {detailsOpen ? (
          <div className="convoy-detail-card">
            <h3>{t("convoyWhyTitle")}</h3>
            {topRiskNeighbour !== null ? (
              <>
                <ul className="convoy-why-list">
                  {topRiskNeighbour.risk.reasons.map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>
                {topRiskNeighbour.risk.fogFactor > 0 ? (
                  <p className="muted small">
                    {t("convoyFogFactorNote", {
                      pct: Math.round(topRiskNeighbour.risk.fogFactor * 100),
                    })}
                  </p>
                ) : null}
              </>
            ) : (
              <p className="muted small">{t("convoyWhyEmpty")}</p>
            )}

            {fogCell?.available &&
            fogCell.visibilityP10M !== null &&
            fogCell.medianM !== null &&
            fogCell.medianM !== undefined ? (
              <p className="small">
                {t("convoyFogSummary", {
                  median: formatVisibility(fogCell.medianM, units),
                  p10: formatVisibility(fogCell.visibilityP10M, units),
                  conf: fogCell.level ? confidenceLabel(lang, fogCell.level) : "—",
                  n: fogCell.reportCount,
                })}
              </p>
            ) : (
              <p className="muted small">{t("convoyFogNoData")}</p>
            )}

            {fogCell?.prior && fogCell.posterior && fogCell.binEdgesM ? (
              <FusionChart
                prior={fogCell.prior}
                posterior={fogCell.posterior}
                binEdgesM={fogCell.binEdgesM}
              />
            ) : null}
          </div>
        ) : null}

        {debugOpen ? (
          <div className="convoy-debug-panel">
            <div>{t("convoyDebugLatency", { ms: socket.latencyMs ?? "—" })}</div>
            <div>{t("convoyDebugNeighbours", { n: neighbours.length })}</div>
            <div>{t("convoyDebugVehicleId", { id: vehicleIdRef.current?.id ?? "—" })}</div>
            {!socket.pageVisible ? <div>{t("convoyDebugPaused")}</div> : null}
            <div className="convoy-debug-msg">
              {t("convoyDebugLastMsg")}: <code>{socket.lastMessagePreview || "—"}</code>
            </div>
          </div>
        ) : null}

        <p className="convoy-limits-note">{t("convoyLimitations")}</p>
      </div>
    </section>
  );
}
