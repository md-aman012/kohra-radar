/** One-tap visibility report flow: GPS -> landmark ladder (or generic bands) -> confirm -> thanks. */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  inIndiaCoverage,
  GENERIC_BANDS_M,
  selectLandmarksForLadder,
  type Landmark,
  type ReportCreatedResponse,
  type Source,
} from "@kohra/core";
import { useI18n } from "../i18n-context.js";
import type { MessageKey } from "../i18n.js";
import { ApiClientError, postReport, toApiClientError } from "../lib/api.js";
import { getOrCreateDeviceId } from "../lib/device.js";
import { formatDistance } from "../lib/format.js";
import {
  GeolocationFailure,
  requestCurrentPosition,
  type GeoFailure,
  type GeoFix,
} from "../lib/geolocation.js";
import { buildReportSubmission, previewReportInterval, type ReportChoice } from "../lib/report.js";
import type { LandmarksStatus } from "../hooks/useLandmarks.js";
import { LandmarkIcon } from "./LandmarkIcon.js";

type GeoProblem = GeoFailure | "outside";

const GEO_ERROR_COPY: Record<GeoProblem, { title: MessageKey; body: MessageKey }> = {
  unsupported: { title: "geoUnsupportedTitle", body: "geoUnsupportedBody" },
  denied: { title: "geoDeniedTitle", body: "geoDeniedBody" },
  unavailable: { title: "geoUnavailableTitle", body: "geoUnavailableBody" },
  timeout: { title: "geoTimeoutTitle", body: "geoTimeoutBody" },
  outside: { title: "geoOutsideTitle", body: "geoOutsideBody" },
};

function submitErrorKey(error: ApiClientError): MessageKey {
  if (error.code === "OUTSIDE_SERVICE_AREA") return "submitErrorOutside";
  if (error.code === "LANDMARK_OUT_OF_RANGE") return "submitErrorLandmark";
  if (error.code === "NETWORK" || error.code === "TIMEOUT" || error.code === "OFFLINE") {
    return "submitErrorNetwork";
  }
  return "submitErrorGeneric";
}

function StateBlock({
  title,
  body,
  busy = false,
}: {
  title: string;
  body: string;
  busy?: boolean;
}) {
  return (
    <div
      className="state-block"
      role={busy ? "status" : undefined}
      aria-live={busy ? "polite" : undefined}
    >
      {busy ? (
        <div className="spinner" aria-hidden="true" />
      ) : (
        <div className="state-mark" aria-hidden="true">
          !
        </div>
      )}
      <h3>{title}</h3>
      <p className="muted">{body}</p>
    </div>
  );
}

export interface ReportFlowProps {
  apiUrl: string;
  online: boolean;
  source: Source;
  landmarks: Landmark[] | null;
  landmarksStatus: LandmarksStatus;
  onReloadLandmarks: () => void;
  onClose: () => void;
  onRecorded: (created: ReportCreatedResponse, fix: GeoFix) => void;
}

export function ReportFlow({
  apiUrl,
  online,
  source,
  landmarks,
  landmarksStatus,
  onReloadLandmarks,
  onClose,
  onRecorded,
}: ReportFlowProps) {
  const { t, units, band } = useI18n();
  const sheetRef = useRef<HTMLElement>(null);
  const [fix, setFix] = useState<GeoFix | null>(null);
  const [geoProblem, setGeoProblem] = useState<GeoProblem | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [choice, setChoice] = useState<ReportChoice | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<ApiClientError | null>(null);
  const [created, setCreated] = useState<ReportCreatedResponse | null>(null);

  // Ask for one GPS fix whenever the flow opens, the user retries, or connectivity returns.
  useEffect(() => {
    if (!online || created !== null) return;
    let cancelled = false;
    setFix(null);
    setGeoProblem(null);
    setChoice(null);
    setSubmitError(null);

    requestCurrentPosition()
      .then((nextFix) => {
        if (cancelled) return;
        if (inIndiaCoverage(nextFix)) setFix(nextFix);
        else setGeoProblem("outside");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setGeoProblem(error instanceof GeolocationFailure ? error.reason : "unavailable");
      });

    return () => {
      cancelled = true;
    };
  }, [attempt, online, created]);

  // Keep focus inside the dialog while it is open and restore it on close.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sheetRef.current?.focus({ preventScroll: true });
    return () => {
      previous?.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || submitting) return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, submitting]);

  const ladder = useMemo(
    () => (fix !== null && landmarks !== null ? selectLandmarksForLadder(fix, landmarks) : null),
    [fix, landmarks],
  );

  const preview = useMemo(() => {
    if (fix === null || landmarks === null || ladder === null || choice === null) return null;
    const compatible =
      ladder.mode === "generic" ? choice.kind === "generic" : choice.kind !== "generic";
    if (!compatible) return null;
    return previewReportInterval({ fix, mode: ladder.mode, choice }, landmarks);
  }, [choice, fix, ladder, landmarks]);

  const handleSubmit = useCallback(async () => {
    if (submitting || preview === null || fix === null || ladder === null || choice === null) {
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const submission = buildReportSubmission(getOrCreateDeviceId(), {
        fix,
        mode: ladder.mode,
        choice,
      });
      const response = await postReport(apiUrl, submission);
      setCreated(response);
      onRecorded(response, fix);
    } catch (error) {
      setSubmitError(toApiClientError(error));
    } finally {
      setSubmitting(false);
    }
  }, [apiUrl, choice, fix, ladder, onRecorded, preview, submitting]);

  const cancelFooter = (
    <footer className="report-footer">
      <button type="button" className="secondary" onClick={onClose}>
        {t("cancel")}
      </button>
    </footer>
  );

  let body: ReactNode;
  let footer: ReactNode = null;

  if (created !== null) {
    body = (
      <div className="report-body">
        <div className="state-block success" role="status">
          <div className="success-mark" aria-hidden="true">
            ✓
          </div>
          <h3>{t("thankYouTitle")}</h3>
          <p>{t("thankYouBody")}</p>
          <div className="recorded-interval">
            <span>{t("submittedIntervalLabel")}</span>
            <strong>{band(created.interval.minM, created.interval.maxM)}</strong>
          </div>
          <p className="muted">{t("thankYouHint")}</p>
        </div>
      </div>
    );
    footer = (
      <footer className="report-footer">
        <button type="button" className="primary" onClick={onClose}>
          {t("viewMap")}
        </button>
      </footer>
    );
  } else if (!online) {
    body = (
      <div className="report-body">
        <StateBlock title={t("reportOfflineTitle")} body={t("reportOfflineBody")} />
      </div>
    );
    footer = cancelFooter;
  } else if (geoProblem !== null) {
    const copy = GEO_ERROR_COPY[geoProblem];
    body = (
      <div className="report-body">
        <StateBlock title={t(copy.title)} body={t(copy.body)} />
      </div>
    );
    footer = (
      <footer className="report-footer button-row">
        {geoProblem !== "unsupported" ? (
          <button
            type="button"
            className="primary"
            onClick={() => setAttempt((value) => value + 1)}
          >
            {t("retry")}
          </button>
        ) : null}
        <button type="button" className="secondary" onClick={onClose}>
          {t("cancel")}
        </button>
      </footer>
    );
  } else if (fix === null) {
    body = (
      <div className="report-body">
        <StateBlock title={t("locateTitle")} body={t("locateHint")} busy />
      </div>
    );
    footer = cancelFooter;
  } else if (landmarks === null) {
    if (landmarksStatus === "error") {
      body = (
        <div className="report-body">
          <StateBlock title={t("landmarkFetchErrorTitle")} body={t("landmarkFetchErrorBody")} />
        </div>
      );
      footer = (
        <footer className="report-footer button-row">
          <button type="button" className="primary" onClick={onReloadLandmarks}>
            {t("retry")}
          </button>
          <button type="button" className="secondary" onClick={onClose}>
            {t("cancel")}
          </button>
        </footer>
      );
    } else {
      body = (
        <div className="report-body">
          <StateBlock title={t("landmarksLoadingTitle")} body={t("locateHint")} busy />
        </div>
      );
      footer = cancelFooter;
    }
  } else if (ladder !== null) {
    const locationLine = (
      <p className="location-line">
        <span className="location-dot" aria-hidden="true" />
        {t("locationFound", {
          acc: formatDistance(Math.max(1, Math.round(fix.accuracyM)), units),
        })}
      </p>
    );

    if (ladder.mode === "landmark") {
      body = (
        <div className="report-body">
          {locationLine}
          <div>
            <h3 className="step-title">{t("landmarkModeTitle")}</h3>
            <p className="muted small step-hint">{t("landmarkModeHint")}</p>
          </div>
          <div className="option-list" role="group" aria-label={t("landmarkModeTitle")}>
            {ladder.items.map((item) => {
              const selected =
                choice !== null &&
                choice.kind === "landmark" &&
                choice.landmarkId === item.landmark.id;
              return (
                <button
                  key={item.landmark.id}
                  type="button"
                  className="option"
                  aria-pressed={selected}
                  disabled={submitting}
                  onClick={() => setChoice({ kind: "landmark", landmarkId: item.landmark.id })}
                >
                  <LandmarkIcon type={item.landmark.type} />
                  <span className="option-text">
                    <span className="option-title">{item.landmark.name}</span>
                    <span className="option-sub">
                      {t("landmarkAway", { d: formatDistance(item.distanceM, units) })}
                    </span>
                  </span>
                  {selected ? (
                    <span className="option-check" aria-hidden="true">
                      ✓
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <div className="option-list" role="group" aria-label={t("optionNoneTitle")}>
            <button
              type="button"
              className="option"
              aria-pressed={choice !== null && choice.kind === "none"}
              disabled={submitting}
              onClick={() => setChoice({ kind: "none" })}
            >
              <span className="option-glyph" aria-hidden="true">
                –
              </span>
              <span className="option-text">
                <span className="option-title">{t("optionNoneTitle")}</span>
                <span className="option-sub">{t("optionNoneSubtitle")}</span>
              </span>
              {choice !== null && choice.kind === "none" ? (
                <span className="option-check" aria-hidden="true">
                  ✓
                </span>
              ) : null}
            </button>
            <button
              type="button"
              className="option"
              aria-pressed={choice !== null && choice.kind === "all"}
              disabled={submitting}
              onClick={() => setChoice({ kind: "all" })}
            >
              <span className="option-glyph" aria-hidden="true">
                ✓
              </span>
              <span className="option-text">
                <span className="option-title">{t("optionAllTitle")}</span>
                <span className="option-sub">{t("optionAllSubtitle")}</span>
              </span>
              {choice !== null && choice.kind === "all" ? (
                <span className="option-check" aria-hidden="true">
                  ✓
                </span>
              ) : null}
            </button>
          </div>
        </div>
      );
    } else {
      body = (
        <div className="report-body">
          {locationLine}
          <div>
            <h3 className="step-title">{t("genericModeTitle")}</h3>
            <p className="muted small step-hint">{t("genericModeHint")}</p>
          </div>
          <div className="band-grid" role="group" aria-label={t("genericModeTitle")}>
            {GENERIC_BANDS_M.map((rangeBand, index) => {
              const selected =
                choice !== null && choice.kind === "generic" && choice.bandIndex === index;
              return (
                <button
                  key={index}
                  type="button"
                  className="band-option"
                  aria-pressed={selected}
                  disabled={submitting}
                  onClick={() => setChoice({ kind: "generic", bandIndex: index })}
                >
                  <span>{band(rangeBand.minM, rangeBand.maxM)}</span>
                  {selected ? (
                    <span className="option-check" aria-hidden="true">
                      ✓
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      );
    }

    footer = (
      <footer className="report-footer">
        {preview !== null ? (
          <p className="preview-line">
            {t("confirmVisibility", { range: band(preview.minM, preview.maxM) })}
          </p>
        ) : (
          <p className="muted small preview-hint">{t("chooseOptionHint")}</p>
        )}
        {submitError !== null ? (
          <p className="error-text" role="alert">
            {t(submitErrorKey(submitError))}
          </p>
        ) : null}
        {source === "SIM" ? <p className="muted small">{t("simViewNote")}</p> : null}
        <button
          type="button"
          className="primary"
          disabled={preview === null || submitting}
          onClick={() => void handleSubmit()}
        >
          {submitting ? t("submitting") : t("confirmButton")}
        </button>
      </footer>
    );
  } else {
    body = null;
  }

  return (
    <div className="overlay">
      <section
        className="report-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-title"
        tabIndex={-1}
        ref={sheetRef}
      >
        <header className="sheet-header">
          <h2 id="report-title">{t("reportTitle")}</h2>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={submitting}
            aria-label={t("reportClose")}
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>
        {body}
        {footer}
      </section>
    </div>
  );
}
