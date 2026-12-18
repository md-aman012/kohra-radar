/** Re-render periodically so "Updated X min ago" stays honest. */

import { useEffect, useState } from "react";

export function useNow(intervalMs = 15_000): number {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);

  return nowMs;
}
