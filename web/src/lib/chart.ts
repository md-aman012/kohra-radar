/** Geometry for the inline prior-vs-posterior SVG chart (pure, testable). */

export interface StepChartGeometry {
  x0: number;
  x1: number;
  yBase: number;
  yTop: number;
  max: number;
}

/** Largest probability mass across the supplied distributions, never zero. */
export function distributionMax(...distributions: ReadonlyArray<readonly number[]>): number {
  let max = 0;
  for (const distribution of distributions) {
    for (const value of distribution) {
      if (Number.isFinite(value) && value > max) max = value;
    }
  }
  return max > 0 ? max : 1;
}

function yFor(value: number, geometry: StepChartGeometry): number {
  const ratio = Math.max(0, value) / geometry.max;
  return geometry.yBase - ratio * (geometry.yBase - geometry.yTop);
}

/** Filled step area from the baseline, for the posterior distribution. */
export function stepAreaPath(values: readonly number[], geometry: StepChartGeometry): string {
  const { x0, x1, yBase, max } = geometry;
  if (values.length === 0 || !(x1 > x0) || !(max > 0)) return "";
  const binWidth = (x1 - x0) / values.length;
  const parts = [`M ${x0} ${yBase}`];

  values.forEach((value, index) => {
    const y = yFor(value, geometry);
    const left = x0 + index * binWidth;
    parts.push(`L ${left} ${y}`, `L ${left + binWidth} ${y}`);
  });

  parts.push(`L ${x1} ${yBase}`, "Z");
  return parts.join(" ");
}

/** Step outline (no baseline) for the prior and the posterior top edge. */
export function stepLinePath(values: readonly number[], geometry: StepChartGeometry): string {
  const { x0, x1, max } = geometry;
  if (values.length === 0 || !(x1 > x0) || !(max > 0)) return "";
  const binWidth = (x1 - x0) / values.length;
  const parts = [`M ${x0} ${yFor(values[0] ?? 0, geometry)}`];

  values.forEach((value, index) => {
    const left = x0 + index * binWidth;
    const y = yFor(value, geometry);
    parts.push(`L ${left + binWidth} ${y}`);
    const next = values[index + 1];
    if (next !== undefined) parts.push(`L ${left + binWidth} ${yFor(next, geometry)}`);
  });

  return parts.join(" ");
}

/** Log-scale x position of a visibility value within the bin edges. */
export function valueToX(
  value: number,
  edgesM: readonly number[],
  x0: number,
  x1: number,
): number | null {
  const min = edgesM[0];
  const max = edgesM[edgesM.length - 1];
  if (min === undefined || max === undefined) return null;
  if (!(value > 0) || !(min > 0) || !(max > min) || !(x1 > x0)) return null;
  const fraction = Math.log(value / min) / Math.log(max / min);
  if (!Number.isFinite(fraction)) return null;
  return x0 + Math.min(1, Math.max(0, fraction)) * (x1 - x0);
}
