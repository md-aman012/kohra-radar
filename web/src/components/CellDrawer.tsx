/** Cell detail drawer: plain-language estimate, confidence, freshness and fusion chart. */

import { useEffect, useRef } from "react";
import {
  FORECAST_ATTRIBUTION,
  LANDMARKS_ATTRIBUTION,
  type FogCell,
  type FogResponse,
} from "@kohra/core";
import { categoryLabel, confidenceLabel } from "../i18n.js";
import { useI18n } from "../i18n-context.js";
import {
  ageMinutes,
  elapsedMinutes,
  formatConfidencePercent,
  formatDistance,
  formatLatLon,
  formatVisibility,
  formatWeight,
} from "../lib/format.js";
import { CATEGORY_FILL_COLORS } from "../lib/map-data.js";
import { FusionChart } from "./FusionChart.js";

export interface CellDrawerProps {
  cell: FogCell;
  fog: FogResponse;
  nowMs: number;
  onClose: () => void;
}

export function CellDrawer({ cell, fog, nowMs, onClose }: CellDrawerProps) {
  const { t, lang, units, band } = useI18n();
  const sheetRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sheetRef.current?.focus({ preventScroll: true });
    return () => {
      previous?.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const coords = formatLatLon(cell.center.lat, cell.center.lon).combined;
  const forecastAgeMin =
    fog.forecast.fetchedAtMs === null ? null : elapsedMinutes(fog.forecast.fetchedAtMs, nowMs);
  const freshnessText =
    forecastAgeMin === null
      ? ""
      : forecastAgeMin === 0
        ? t("drawerForecastFetchedNow")
        : t("drawerForecastFetched", { n: forecastAgeMin });

  return (
    <aside
      className="drawer"
      role="dialog"
      aria-modal="false"
      aria-labelledby="drawer-title"
      tabIndex={-1}
      ref={sheetRef}
    >
      <header className="drawer-header">
        <div>
          <h2 id="drawer-title">{t("drawerTitle")}</h2>
          <p className="drawer-coords">{t("drawerApproxLocation", { coords })}</p>
        </div>
        <button
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label={t("drawerClose")}
        >
          <span aria-hidden="true">×</span>
        </button>
      </header>

      <div className="drawer-body">
        <p className="drawer-summary">
          {t("drawerSummary", {
            median: formatVisibility(cell.medianM, units),
            p10: formatVisibility(cell.p10M, units),
            p90: formatVisibility(cell.p90M, units),
          })}
        </p>

        <div className="chip-row">
          <span className="chip chip-category">
            <span
              className="category-swatch"
              style={{ backgroundColor: CATEGORY_FILL_COLORS[cell.category] }}
              aria-hidden="true"
            />
            {categoryLabel(lang, cell.category)}
          </span>
          <span className={`chip confidence-badge confidence-${cell.level}`}>
            <span className="confidence-dot" aria-hidden="true" />
            {t("drawerConfidence", {
              level: confidenceLabel(lang, cell.level),
              pct: formatConfidencePercent(cell.confidence),
            })}
          </span>
          {fog.source === "SIM" ? <span className="badge badge-sim">{t("simBadge")}</span> : null}
        </div>

        <dl className="drawer-meta">
          <div>
            <dt>{t("drawerReports", { n: cell.reportCount })}</dt>
            {cell.reportCount > 0 ? (
              <>
                {cell.latestReportAgeMin !== null ? (
                  <dd>{t("drawerFreshest", { n: ageMinutes(cell.latestReportAgeMin) })}</dd>
                ) : null}
                {cell.nearestReportDistanceM !== null ? (
                  <dd>
                    {t("drawerNearest", {
                      d: formatDistance(cell.nearestReportDistanceM, units),
                    })}
                  </dd>
                ) : null}
              </>
            ) : (
              <dd>{cell.forecastUsed ? t("drawerNoReports") : t("drawerNoReportsNoForecast")}</dd>
            )}
          </div>
          <div>
            {cell.forecastUsed && cell.forecastM !== null ? (
              <dt>
                {t("drawerForecast", { v: formatVisibility(cell.forecastM, units) })}
                {freshnessText !== "" ? <span className="meta-sep"> · {freshnessText}</span> : null}
              </dt>
            ) : (
              <dt>{t("drawerForecastUnavailable")}</dt>
            )}
          </div>
        </dl>

        <section className="drawer-section" aria-labelledby="chart-title">
          <h3 id="chart-title">{t("chartTitle")}</h3>
          <FusionChart prior={cell.prior} posterior={cell.posterior} binEdgesM={fog.binEdgesM} />
          <p className="chart-note">{t("chartNote")}</p>
        </section>

        <section className="drawer-section" aria-labelledby="reports-title">
          <h3 id="reports-title">{t("reportsListTitle")}</h3>
          {cell.topReports.length === 0 ? (
            <p className="muted small">{t("reportsListEmpty")}</p>
          ) : (
            <ul className="reports-list">
              {cell.topReports.map((report) => {
                const mode =
                  report.mode === "landmark" ? t("reportModeLandmark") : t("reportModeGeneric");
                return (
                  <li key={report.id}>
                    <div className="report-row">
                      <span className={`tag ${report.source === "SIM" ? "tag-sim" : "tag-live"}`}>
                        {report.source === "SIM" ? t("reportTagSim") : t("reportTagLive")}
                      </span>
                      <strong>{band(report.minM, report.maxM)}</strong>
                    </div>
                    <p className="muted small report-meta">
                      {t("reportMeta", {
                        mode,
                        d: formatDistance(report.distanceM, units),
                        n: ageMinutes(report.ageMin),
                        w: formatWeight(report.weight),
                      })}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <p className="attribution drawer-attribution">
          {FORECAST_ATTRIBUTION} · {LANDMARKS_ATTRIBUTION}
        </p>
      </div>
    </aside>
  );
}
