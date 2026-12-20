import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { CITY, FORECAST_ATTRIBUTION, LANDMARKS_ATTRIBUTION, inIndiaCoverage, tileForPoint, type LatLon, type ReportCreatedResponse, type Source } from "@kohra/core";
import { useI18n } from "./i18n-context.js";
import { useFogFeed } from "./hooks/useFogFeed.js";
import { useLandmarks } from "./hooks/useLandmarks.js";
import { useNow } from "./hooks/useNow.js";
import { useOnline } from "./hooks/useOnline.js";
import type { ApiClientError } from "./lib/api.js";
import { readWebConfig } from "./lib/env.js";
import { elapsedMinutes } from "./lib/format.js";
import { CellDrawer } from "./components/CellDrawer.js";
import { ConvoyScreen } from "./components/ConvoyScreen.js";
import { Legend } from "./components/Legend.js";
import { MapView } from "./components/MapView.js";
import { ReportFlow } from "./components/ReportFlow.js";

type ActiveTab = "fog" | "convoy";

const SKELETON_CELLS = Array.from({ length: 64 }, (_, index) => index);

function FogErrorCard({ error, onRetry }: { error: ApiClientError | null; onRetry: () => void }) {
  const { t } = useI18n();
  let title = t("errorTitle");
  let body = t("errorServerBody");
  let canRetry = true;

  if (error === null) {
    title = t("errorEmptyTitle");
    body = t("errorEmptyBody");
  } else if (error.code === "NOT_CONFIGURED") {
    title = t("errorConfigTitle");
    body = t("errorConfigBody");
    canRetry = false;
  } else if (error.code === "OFFLINE") {
    title = t("errorOfflineTitle");
    body = t("errorOfflineBody");
    canRetry = false;
  } else if (error.code === "NETWORK" || error.code === "TIMEOUT") {
    body = t("errorNetworkBody");
  } else if (error.code === "BAD_RESPONSE") {
    body = t("errorBadResponseBody");
  }

  return (
    <div className="state-wrap">
      <div className="state-card" role="alert">
        <div className="state-mark" aria-hidden="true">
          !
        </div>
        <h2>{title}</h2>
        <p>{body}</p>
        {canRetry ? (
          <button type="button" className="primary" onClick={onRetry}>
            {t("retry")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export default function App() {
  const { t, toggleLang } = useI18n();
  const config = useMemo(() => readWebConfig(), []);
  const online = useOnline();
  const nowMs = useNow(15_000);
  const [tile, setTile] = useState(() => tileForPoint(CITY.center));
  const [focusPosition, setFocusPosition] = useState<LatLon | null>(null);
  const feed = useFogFeed(config.apiUrl, online, tile);
  const landmarksState = useLandmarks(config.apiUrl, online);

  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [mapKey, setMapKey] = useState(0);
  const [activeTab, setActiveTab] = useState<ActiveTab>("fog");

  const { fog, source, status, error, refreshing, refreshError } = feed;
  const { refresh: refreshFog, switchSource: setFogSource } = feed;

  const isSim = source === "SIM" || fog?.source === "SIM";
  const totalReports = useMemo(
    () => fog?.cells.reduce((sum, cell) => sum + cell.reportCount, 0) ?? 0,
    [fog],
  );
  const selectedCell = useMemo(() => {
    if (selectedIndex === null || fog === null) return null;
    return fog.cells.find((cell) => cell.index === selectedIndex) ?? null;
  }, [fog, selectedIndex]);

  const isEmpty = status === "ready" && fog !== null && fog.cells.length === 0;
  const mapFailed = (status === "error" && fog === null) || isEmpty;
  const showSkeleton = !mapFailed && fog === null && status === "loading";
  const showLiveEmpty =
    online &&
    source === "LIVE" &&
    status === "ready" &&
    fog !== null &&
    fog.cells.length > 0 &&
    totalReports === 0;

  const updatedMin = fog === null ? null : elapsedMinutes(fog.generatedAtMs, nowMs);
  const updatedLabel =
    updatedMin === null
      ? ""
      : updatedMin === 0
        ? t("updatedJustNow")
        : t("updatedMinAgo", { n: updatedMin });

  const handleSelectCell = useCallback((index: number) => setSelectedIndex(index), []);
  const handleCloseDrawer = useCallback(() => setSelectedIndex(null), []);
  const handleMapError = useCallback(() => setMapError(true), []);
  const handleRetryMap = useCallback(() => {
    setMapError(false);
    setMapKey((value) => value + 1);
  }, []);
  const handleOpenReport = useCallback(() => {
    setSelectedIndex(null);
    setReportOpen(true);
  }, []);
  const handleCloseReport = useCallback(() => setReportOpen(false), []);
  const handleSourceChange = useCallback(
    (next: Source) => {
      setSelectedIndex(null);
      setFogSource(next);
    },
    [setFogSource],
  );
  const handlePositionChange = useCallback((point: LatLon) => {
    if (!inIndiaCoverage(point)) return;
    const next = tileForPoint(point);
    setTile((previous) => previous.id === next.id ? previous : next);
  }, []);
  const handleRecorded = useCallback((_created: ReportCreatedResponse, point: LatLon) => {
    handlePositionChange(point);
    setFocusPosition({ lat: point.lat, lon: point.lon });
    if (source === "LIVE") refreshFog();
    else setFogSource("LIVE");
  }, [handlePositionChange, refreshFog, setFogSource, source]);

  // A basemap error on the previous mount should not stick after a retry/remount.
  useEffect(() => {
    setMapError(false);
  }, [mapKey]);

  const notices: ReactNode[] = [];
  if (config.mapStyleUrl === null) {
    notices.push(
      <p className="map-notice" key="no-basemap">
        {t("noBasemapNotice")}
      </p>,
    );
  }
  if (config.mapStyleIsDevFallback) {
    notices.push(
      <p className="map-notice" key="dev-basemap">
        {t("devBasemapNotice")}
      </p>,
    );
  }
  if (mapError) {
    notices.push(
      <p className="map-notice" key="basemap-error">
        {t("basemapErrorNotice")}
        <button type="button" className="link-button" onClick={handleRetryMap}>
          {t("retry")}
        </button>
      </p>,
    );
  }
  if (online && refreshError !== null) {
    notices.push(
      <p className="map-notice map-notice-warn" key="refresh-error">
        {t("refreshFailed")}
        <button type="button" className="link-button" onClick={refreshFog}>
          {t("retry")}
        </button>
      </p>,
    );
  }

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <h1>{t("appName")}</h1>
            <p>{t("cityLine")}</p>
          </div>
        </div>
        <button
          type="button"
          className="lang-button"
          onClick={toggleLang}
          aria-label={t("switchLanguageAria")}
        >
          {t("languageButton")}
        </button>
      </header>

      {activeTab === "fog" ? (
        <>
          <div className="status-bar">
            <div className="segmented" role="group" aria-label={t("sourceGroupLabel")}>
              <button
                type="button"
                aria-pressed={source === "LIVE"}
                onClick={() => handleSourceChange("LIVE")}
              >
                {t("sourceLive")}
              </button>
              <button
                type="button"
                aria-pressed={source === "SIM"}
                onClick={() => handleSourceChange("SIM")}
              >
                {t("sourceSim")}
              </button>
            </div>
            {isSim ? <span className="badge badge-sim">{t("simBadge")}</span> : null}
            <div className="status-right">
              {updatedLabel !== "" ? <span className="updated">{updatedLabel}</span> : null}
              <button
                type="button"
                className="icon-button refresh-button"
                onClick={refreshFog}
                disabled={!online || refreshing}
                aria-label={t("refreshAria")}
                aria-busy={refreshing}
              >
                <svg
                  className={refreshing ? "icon spinning" : "icon"}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v6h-6" />
                </svg>
              </button>
            </div>
          </div>

          {isSim ? (
            <div className="banner banner-sim" role="status">
              {t("simBanner")}
            </div>
          ) : null}
          {!online && fog !== null ? (
            <div className="banner banner-offline" role="status">
              {t("offlineBanner")}
            </div>
          ) : null}
          {showLiveEmpty && fog !== null ? (
            <div className="banner banner-info" role="status">
              {fog.forecast.available ? t("liveEmpty") : t("liveEmptyNoForecast")}
            </div>
          ) : null}

          <section className="map-stage" aria-busy={showSkeleton}>
            {mapFailed ? (
              <FogErrorCard error={status === "error" ? error : null} onRetry={refreshFog} />
            ) : (
              <>
                <MapView
                  key={mapKey}
                  fog={fog}
                  selectedCell={selectedCell}
                  styleUrl={config.mapStyleUrl}
                  ariaLabel={t("mapAria")}
                  onSelectCell={handleSelectCell}
                  onMapError={handleMapError}
                  onPositionChange={handlePositionChange}
                  focusPosition={focusPosition}
                  initialPosition={tile.center}
                />
                {showSkeleton ? (
                  <div className="map-skeleton" role="status" aria-label={t("loadingAria")}>
                    <div className="map-skeleton-grid" aria-hidden="true">
                      {SKELETON_CELLS.map((cell) => (
                        <span className="map-skeleton-cell" key={cell} />
                      ))}
                    </div>
                    <span className="map-skeleton-label">{t("loadingMap")}</span>
                  </div>
                ) : null}
                {notices.length > 0 ? <div className="map-notices">{notices}</div> : null}
              </>
            )}
          </section>
          <p className="muted small">{t("tileHint")}</p>

          <footer className="app-footer">
            <Legend />
            <button
              type="button"
              className="primary report-button"
              onClick={handleOpenReport}
              disabled={config.apiUrl === null}
            >
              {t("reportButton")}
            </button>
            <p className="attribution">
              {FORECAST_ATTRIBUTION} · {LANDMARKS_ATTRIBUTION}
            </p>
          </footer>
        </>
      ) : (
        <ConvoyScreen apiUrl={config.apiUrl} wsUrl={config.convoyWsUrl} online={online} />
      )}

      <nav className="bottom-tabs" aria-label={t("tabsAria")}>
        <button
          type="button"
          className={activeTab === "fog" ? "bottom-tab is-active" : "bottom-tab"}
          aria-current={activeTab === "fog" ? "page" : undefined}
          onClick={() => setActiveTab("fog")}
        >
          {t("tabFogMap")}
        </button>
        <button
          type="button"
          className={activeTab === "convoy" ? "bottom-tab is-active" : "bottom-tab"}
          aria-current={activeTab === "convoy" ? "page" : undefined}
          onClick={() => {
            setSelectedIndex(null);
            setReportOpen(false);
            setActiveTab("convoy");
          }}
        >
          {t("tabConvoy")}
        </button>
      </nav>

      {activeTab === "fog" && selectedCell !== null && fog !== null ? (
        <CellDrawer cell={selectedCell} fog={fog} nowMs={nowMs} onClose={handleCloseDrawer} />
      ) : null}

      {activeTab === "fog" && reportOpen && config.apiUrl !== null ? (
        <ReportFlow
          apiUrl={config.apiUrl}
          online={online}
          source={source}
          landmarks={landmarksState.landmarks}
          landmarksStatus={landmarksState.status}
          onReloadLandmarks={landmarksState.reload}
          onClose={handleCloseReport}
          onRecorded={handleRecorded}
        />
      ) : null}
    </div>
  );
}
