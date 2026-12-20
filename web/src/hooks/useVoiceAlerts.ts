/**
 * Spoken alerts (Web Speech API) + vibration on critical warnings.
 * Debounces repeated alerts per key to at most once every 20 seconds.
 */

import { useCallback, useRef } from "react";
import { ALERT_DEDUPE_WINDOW_MS } from "@kohra/core";
import type { Lang } from "../i18n.js";

export function useVoiceAlerts(enabled: boolean, lang: Lang) {
  const lastSpokenRef = useRef<Map<string, number>>(new Map());

  const announce = useCallback(
    (key: string, text: string, level: "caution" | "warning" | "critical") => {
      const now = Date.now();
      const last = lastSpokenRef.current.get(key) ?? 0;
      if (now - last < ALERT_DEDUPE_WINDOW_MS) return;
      lastSpokenRef.current.set(key, now);

      if (level === "critical" && typeof navigator !== "undefined" && "vibrate" in navigator) {
        try {
          navigator.vibrate([200, 100, 200]);
        } catch {
          // Ignore vibration denial.
        }
      }

      if (!enabled || typeof window === "undefined" || !("speechSynthesis" in window)) return;
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = lang === "hi" ? "hi-IN" : "en-IN";
        utter.rate = level === "critical" ? 1.12 : 1.0;
        window.speechSynthesis.speak(utter);
      } catch {
        // Ignore speech synthesis errors on restricted browsers.
      }
    },
    [enabled, lang],
  );

  return { announce };
}
