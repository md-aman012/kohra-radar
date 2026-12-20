/**
 * Heading-up 2D HTML5 Canvas radar for Convoy Guard.
 * Ego is centred pointing straight up; range rings at 100 / 250 / 500 m.
 * Nearby vehicles show heading arrow, colour by risk, "SIM" label when simulated,
 * and dimmed style for oncoming traffic.
 */

import { useEffect, useRef } from "react";
import { headingToUnitVector, projectToLocalMeters, type HazardRecord } from "@kohra/core";
import { projectToRadarCanvas, riskColorHex } from "../lib/convoy-client.js";
import type { ConvoyNeighbour } from "../lib/convoy-types.js";

export interface ConvoyRadarCanvasProps {
  egoLat: number;
  egoLon: number;
  egoHeadingDeg: number;
  neighbours: readonly ConvoyNeighbour[];
  hazards: readonly HazardRecord[];
  maxRangeM?: number;
  ariaLabel: string;
}

const RINGS_M = [100, 250, 500] as const;

export function ConvoyRadarCanvas({
  egoLat,
  egoLon,
  egoHeadingDeg,
  neighbours,
  hazards,
  maxRangeM = 500,
  ariaLabel,
}: ConvoyRadarCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssWidth = canvas.clientWidth || 320;
    const cssHeight = canvas.clientHeight || 320;
    const targetW = Math.round(cssWidth * dpr);
    const targetH = Math.round(cssHeight * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    // Background
    ctx.fillStyle = "#050911";
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    const cx = cssWidth / 2;
    const cy = cssHeight * 0.56;
    const radiusPx = Math.max(80, Math.min(cssWidth * 0.46, cy - 16));

    // Radial glow
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, radiusPx);
    grad.addColorStop(0, "rgba(56, 189, 248, 0.14)");
    grad.addColorStop(1, "rgba(5, 9, 17, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, radiusPx, 0, Math.PI * 2);
    ctx.fill();

    // Same-road ±20 m corridor highlight ahead
    const halfCorridorPx = (20 / maxRangeM) * radiusPx;
    ctx.fillStyle = "rgba(56, 189, 248, 0.06)";
    ctx.fillRect(cx - halfCorridorPx, cy - radiusPx, halfCorridorPx * 2, radiusPx);

    // Crosshairs
    ctx.strokeStyle = "rgba(148, 163, 184, 0.18)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, cy - radiusPx);
    ctx.lineTo(cx, cy + radiusPx * 0.72);
    ctx.moveTo(cx - radiusPx, cy);
    ctx.lineTo(cx + radiusPx, cy);
    ctx.stroke();

    // Range rings (100 / 250 / 500 m)
    ctx.font = "600 11px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    for (const rM of RINGS_M) {
      if (rM > maxRangeM) continue;
      const rPx = (rM / maxRangeM) * radiusPx;
      ctx.strokeStyle =
        rM === maxRangeM ? "rgba(125, 211, 252, 0.42)" : "rgba(148, 163, 184, 0.25)";
      ctx.lineWidth = rM === maxRangeM ? 1.5 : 1;
      ctx.beginPath();
      ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = "rgba(159, 176, 200, 0.85)";
      ctx.fillText(`${rM}m`, cx + 5, cy - rPx + 14);
    }

    // Hazards projected into ego heading-up frame
    const egoUnit = headingToUnitVector(egoHeadingDeg);
    const rightEast = egoUnit.north;
    const rightNorth = -egoUnit.east;

    for (const hz of hazards) {
      const local = projectToLocalMeters(hz, { lat: egoLat, lon: egoLon });
      const along = local.eastM * egoUnit.east + local.northM * egoUnit.north;
      const cross = local.eastM * rightEast + local.northM * rightNorth;
      const pt = projectToRadarCanvas({
        alongTrackM: along,
        crossTrackM: cross,
        maxRangeM,
        radiusPx,
        centerX: cx,
        centerY: cy,
      });

      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.fillStyle = "#f97316";
      ctx.strokeStyle = "#fff7ed";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -10);
      ctx.lineTo(9, 7);
      ctx.lineTo(-9, 7);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#fff7ed";
      ctx.font = "700 10px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("!", 0, 1);
      ctx.restore();
    }

    // Nearby vehicles
    for (const v of neighbours) {
      const isOncoming = v.relative.relation === "oncoming";
      const pt = projectToRadarCanvas({
        alongTrackM: v.relative.alongTrackM,
        crossTrackM: v.relative.crossTrackM,
        maxRangeM,
        radiusPx,
        centerX: cx,
        centerY: cy,
      });

      const color = isOncoming ? "#64748b" : riskColorHex(v.risk.level);
      const headingRad = (v.relative.headingDiffDeg * Math.PI) / 180;

      ctx.save();
      ctx.globalAlpha = isOncoming ? 0.45 : pt.clamped ? 0.72 : 1.0;
      ctx.translate(pt.x, pt.y);

      // Rotating heading arrow
      ctx.save();
      ctx.rotate(headingRad);
      ctx.fillStyle = color;
      ctx.strokeStyle = "#050911";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -11);
      ctx.lineTo(8, 8);
      ctx.lineTo(0, 4);
      ctx.lineTo(-8, 8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Distance + SIM tag label
      const distLabel = `${Math.round(v.relative.distanceM)}m`;
      const tag = v.source === "SIM" ? `SIM ${distLabel}` : distLabel;
      ctx.font = "700 10px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillStyle = v.source === "SIM" ? "#fde047" : "#e2e8f0";
      ctx.fillText(tag, 0, 11);

      ctx.restore();
    }

    // Ego triangle at centre pointing straight up
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = "#38bdf8";
    ctx.strokeStyle = "#f0f9ff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -13);
    ctx.lineTo(10, 10);
    ctx.lineTo(0, 5);
    ctx.lineTo(-10, 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }, [egoLat, egoLon, egoHeadingDeg, neighbours, hazards, maxRangeM]);

  return (
    <canvas ref={canvasRef} className="convoy-radar-canvas" role="img" aria-label={ariaLabel} />
  );
}
