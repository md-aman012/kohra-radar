/** Compact always-visible legend for fog categories and confidence encoding. */

import { CATEGORY_THRESHOLDS_M, type VisibilityCategory } from "@kohra/core";
import { bandWords, categoryLabel, confidenceLabel, translate, type Lang } from "../i18n.js";
import { useI18n } from "../i18n-context.js";
import { formatBandLabel, formatVisibility, type UnitWords } from "../lib/format.js";
import { CATEGORY_FILL_COLORS, CATEGORY_ORDER } from "../lib/map-data.js";

const CONFIDENCE_LEVELS = ["high", "medium", "low"] as const;

function categoryRange(category: VisibilityCategory, lang: Lang, units: UnitWords): string {
  const thresholds = CATEGORY_THRESHOLDS_M;
  const words = bandWords(lang);

  switch (category) {
    case "very_dense":
      return formatBandLabel(0, thresholds.veryDenseUpper, words, units);
    case "dense":
      return formatBandLabel(thresholds.veryDenseUpper, thresholds.denseUpper, words, units);
    case "moderate":
      return formatBandLabel(thresholds.denseUpper, thresholds.moderateUpper, words, units);
    case "shallow":
      return formatBandLabel(thresholds.moderateUpper, thresholds.shallowUpper, words, units);
    case "mist":
      return formatBandLabel(thresholds.shallowUpper, thresholds.mistUpper, words, units);
    case "clear":
      return translate(lang, "bandOver", {
        v: formatVisibility(thresholds.mistUpper, units),
      });
  }
}

export function Legend() {
  const { t, lang, units } = useI18n();
  return (
    <section className="legend" aria-label={t("legendTitle")}>
      <div className="legend-heading">
        <h2>{t("legendTitle")}</h2>
        <div className="legend-confidence">
          <span>{t("legendConfidence")}</span>
          {CONFIDENCE_LEVELS.map((level) => (
            <span className="conf-key" key={level}>
              <span className={`conf-swatch conf-${level}`} aria-hidden="true" />
              {confidenceLabel(lang, level)}
            </span>
          ))}
        </div>
      </div>
      <div className="legend-items">
        {CATEGORY_ORDER.map((category) => (
          <span className="legend-item" key={category}>
            <span
              className="legend-swatch"
              style={{ backgroundColor: CATEGORY_FILL_COLORS[category] }}
              aria-hidden="true"
            />
            <span className="legend-label">{categoryLabel(lang, category)}</span>
            <span className="legend-range">{categoryRange(category, lang, units)}</span>
          </span>
        ))}
      </div>
      <p className="legend-note">{t("legendConfidenceNote")}</p>
    </section>
  );
}
