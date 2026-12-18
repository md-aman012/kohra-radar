/** Simple line icons for landmark types used in the one-tap ladder. */

import type { LandmarkType } from "@kohra/core";
import type { ReactNode } from "react";

function pathsFor(type: LandmarkType): ReactNode {
  switch (type) {
    case "water_tower":
      return (
        <>
          <path d="M6 4h12v6H6z" />
          <path d="M9 10l-3 12M15 10l3 12M7 16h10" />
        </>
      );
    case "tower":
    case "mast":
      return (
        <>
          <path d="M12 2v20M8 22h8M9 6h6M10 10h4M10.5 14h3" />
        </>
      );
    case "chimney":
      return (
        <>
          <path d="M8 22V6h6v16M14 6l3-2M8 22h8M9 10h4M9 14h4" />
        </>
      );
    case "place_of_worship":
      return (
        <>
          <path d="M12 2l4 6H8l4-6zM5 22v-9h14v9M9 22v-5h6v5" />
        </>
      );
    case "railway_station":
      return (
        <>
          <rect x="5" y="3" width="14" height="14" rx="3" />
          <path d="M8 7h8M8 11h8M9 20l-2 2M15 20l2 2M9 17h6" />
        </>
      );
    case "bridge":
      return (
        <>
          <path d="M3 16h18M6 16v4M18 16v4M4 12c3-5 13-5 16 0M8 16v-3M12 16v-4M16 16v-3" />
        </>
      );
    case "building":
      return (
        <>
          <rect x="4" y="7" width="16" height="14" rx="1" />
          <path d="M9 11h2M13 11h2M9 15h2M13 15h2M10 21v-3h4v3" />
        </>
      );
    case "other":
    default:
      return (
        <>
          <path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" />
          <circle cx="12" cy="10" r="2.5" />
        </>
      );
  }
}

export function LandmarkIcon({ type }: { type: LandmarkType }) {
  return (
    <svg
      className="landmark-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {pathsFor(type)}
    </svg>
  );
}
