/** Inline SVG showing the forecast prior against the fused posterior. */

import { useI18n } from "../i18n-context.js";
import {
  distributionMax,
  stepAreaPath,
  stepLinePath,
  valueToX,
  type StepChartGeometry,
} from "../lib/chart.js";
import { formatVisibility } from "../lib/format.js";

const WIDTH = 320;
const HEIGHT = 132;
const PAD_LEFT = 8;
const PAD_RIGHT = 8;
const PAD_TOP = 10;
const PAD_BOTTOM = 22;

const TICK_VALUES_M = [50, 200, 1_000, 4_000, 12_000] as const;

export interface FusionChartProps {
  prior: readonly number[];
  posterior: readonly number[];
  binEdgesM: readonly number[];
}

export function FusionChart({ prior, posterior, binEdgesM }: FusionChartProps) {
  const { t, units } = useI18n();
  const geometry: StepChartGeometry = {
    x0: PAD_LEFT,
    x1: WIDTH - PAD_RIGHT,
    yBase: HEIGHT - PAD_BOTTOM,
    yTop: PAD_TOP,
    max: distributionMax(prior, posterior),
  };

  const priorLine = stepLinePath(prior, geometry);
  const posteriorArea = stepAreaPath(posterior, geometry);
  const posteriorLine = stepLinePath(posterior, geometry);
  const ticks: Array<{ value: number; x: number; label: string }> = [];
  for (const value of TICK_VALUES_M) {
    const x = valueToX(value, binEdgesM, geometry.x0, geometry.x1);
    if (x !== null) ticks.push({ value, x, label: formatVisibility(value, units) });
  }

  return (
    <figure className="chart">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={t("chartAria")}
        preserveAspectRatio="xMidYMid meet"
      >
        <title>{t("chartAria")}</title>
        <line
          className="chart-axis"
          x1={geometry.x0}
          y1={geometry.yBase}
          x2={geometry.x1}
          y2={geometry.yBase}
        />
        {posteriorArea !== "" ? <path className="chart-posterior-area" d={posteriorArea} /> : null}
        {priorLine !== "" ? <path className="chart-prior" d={priorLine} /> : null}
        {posteriorLine !== "" ? <path className="chart-posterior-line" d={posteriorLine} /> : null}
        {ticks.map((tick, index) => {
          const anchor = index === 0 ? "start" : index === ticks.length - 1 ? "end" : "middle";
          return (
            <g key={tick.value}>
              <line
                className="chart-tick-mark"
                x1={tick.x}
                y1={geometry.yBase}
                x2={tick.x}
                y2={geometry.yBase + 3}
              />
              <text className="chart-tick" x={tick.x} y={geometry.yBase + 13} textAnchor={anchor}>
                {tick.label}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="chart-legend">
        <span>
          <span className="chart-key chart-key-prior" aria-hidden="true" />
          {t("chartPrior")}
        </span>
        <span>
          <span className="chart-key chart-key-posterior" aria-hidden="true" />
          {t("chartPosterior")}
        </span>
      </figcaption>
    </figure>
  );
}
