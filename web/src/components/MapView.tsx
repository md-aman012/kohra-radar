/** MapLibre map: Patna basemap, fog cells coloured by median visibility, low-confidence hatch. */

import { useEffect, useRef } from "react";
import maplibregl, {
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  type StyleSpecification,
} from "maplibre-gl";
import { CITY, GRID_COLS, GRID_ROWS, INDIA_COVERAGE, inIndiaCoverage, type FogCell, type FogResponse, type LatLon } from "@kohra/core";
import {
  CATEGORY_FILL_COLORS,
  CONFIDENCE_FILL_OPACITY,
  cellIndexAtPoint,
  cellsFeatureCollection,
  selectedFeature,
} from "../lib/map-data.js";

const CELLS_SOURCE = "fog-cells";
const SELECTED_SOURCE = "selected-cell";
const HATCH_IMAGE = "fog-hatch";

const EMPTY_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [
    {
      id: "plain-background",
      type: "background",
      paint: { "background-color": "#dbe4ee" },
    },
  ],
};

const FILL_COLOR: ExpressionSpecification = [
  "match",
  ["get", "category"],
  "very_dense",
  CATEGORY_FILL_COLORS.very_dense,
  "dense",
  CATEGORY_FILL_COLORS.dense,
  "moderate",
  CATEGORY_FILL_COLORS.moderate,
  "shallow",
  CATEGORY_FILL_COLORS.shallow,
  "mist",
  CATEGORY_FILL_COLORS.mist,
  "clear",
  CATEGORY_FILL_COLORS.clear,
  "#94a3b8",
];

const FILL_OPACITY: ExpressionSpecification = [
  "match",
  ["get", "level"],
  "high",
  CONFIDENCE_FILL_OPACITY.high,
  "medium",
  CONFIDENCE_FILL_OPACITY.medium,
  "low",
  CONFIDENCE_FILL_OPACITY.low,
  CONFIDENCE_FILL_OPACITY.low,
];

const LOW_CONFIDENCE_FILTER: FilterSpecification = ["==", ["get", "level"], "low"];

/** Diagonal hatch tile painted over low-confidence cells on top of the faded fill. */
function makeHatchImage(): ImageData {
  const size = 8;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if ((x + y) % 6 >= 2) continue;
      const offset = (y * size + x) * 4;
      data[offset] = 11;
      data[offset + 1] = 18;
      data[offset + 2] = 32;
      data[offset + 3] = 120;
    }
  }
  return new ImageData(data, size, size);
}

function geoJsonSource(map: maplibregl.Map, id: string): GeoJSONSource | undefined {
  const source = map.getSource(id);
  return source === undefined ? undefined : (source as GeoJSONSource);
}

export interface MapViewProps {
  fog: FogResponse | null;
  selectedCell: FogCell | null;
  styleUrl: string | null;
  ariaLabel: string;
  onSelectCell: (index: number) => void;
  onMapError: () => void;
  onPositionChange: (point: LatLon) => void;
  focusPosition: LatLon | null;
  initialPosition: LatLon;
}

export function MapView({
  fog,
  selectedCell,
  styleUrl,
  ariaLabel,
  onSelectCell,
  onMapError,
  onPositionChange,
  focusPosition,
  initialPosition,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const fogRef = useRef(fog);
  const selectedRef = useRef(selectedCell);
  const onSelectRef = useRef(onSelectCell);
  const onErrorRef = useRef(onMapError);
  const onPositionRef = useRef(onPositionChange);
  const initialPositionRef = useRef(initialPosition);

  useEffect(() => {
    onSelectRef.current = onSelectCell;
    onErrorRef.current = onMapError;
    onPositionRef.current = onPositionChange;
  });

  useEffect(() => {
    if (focusPosition !== null) {
      mapRef.current?.flyTo({ center: [focusPosition.lon, focusPosition.lat], zoom: 11 });
    }
  }, [focusPosition]);

  useEffect(() => {
    fogRef.current = fog;
    const map = mapRef.current;
    if (map === null || !readyRef.current) return;
    geoJsonSource(map, CELLS_SOURCE)?.setData(cellsFeatureCollection(fog?.cells ?? []));
  }, [fog]);

  useEffect(() => {
    selectedRef.current = selectedCell;
    const map = mapRef.current;
    if (map === null || !readyRef.current) return;
    geoJsonSource(map, SELECTED_SOURCE)?.setData(selectedFeature(selectedCell));
  }, [selectedCell]);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return;
    readyRef.current = false;

    const map = new maplibregl.Map({
      container,
      style: styleUrl ?? EMPTY_STYLE,
      center: [initialPositionRef.current.lon, initialPositionRef.current.lat],
      zoom: 11,
      minZoom: 4,
      maxZoom: 17,
      maxBounds: [
        [INDIA_COVERAGE.west - 1, INDIA_COVERAGE.south - 1],
        [INDIA_COVERAGE.east + 1, INDIA_COVERAGE.north + 1],
      ],
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    });
    mapRef.current = map;
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.addControl(new maplibregl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true }, trackUserLocation: false,
    }), "top-right");

    const addFogLayers = () => {
      if (map.getSource(CELLS_SOURCE) !== undefined) return;
      map.addSource(CELLS_SOURCE, {
        type: "geojson",
        data: cellsFeatureCollection(fogRef.current?.cells ?? []),
      });
      map.addLayer({
        id: "fog-cells-fill",
        type: "fill",
        source: CELLS_SOURCE,
        paint: { "fill-color": FILL_COLOR, "fill-opacity": FILL_OPACITY },
      });
      if (!map.hasImage(HATCH_IMAGE)) {
        map.addImage(HATCH_IMAGE, makeHatchImage());
      }
      map.addLayer({
        id: "fog-cells-hatch",
        type: "fill",
        source: CELLS_SOURCE,
        filter: LOW_CONFIDENCE_FILTER,
        paint: { "fill-pattern": HATCH_IMAGE, "fill-opacity": 0.9 },
      });
      map.addLayer({
        id: "fog-cells-borders",
        type: "line",
        source: CELLS_SOURCE,
        paint: { "line-color": "#0b1220", "line-opacity": 0.22, "line-width": 0.6 },
      });
      map.addSource(SELECTED_SOURCE, {
        type: "geojson",
        data: selectedFeature(selectedRef.current),
      });
      map.addLayer({
        id: "selected-cell-halo",
        type: "line",
        source: SELECTED_SOURCE,
        paint: { "line-color": "#ffffff", "line-opacity": 0.9, "line-width": 5 },
      });
      map.addLayer({
        id: "selected-cell-line",
        type: "line",
        source: SELECTED_SOURCE,
        paint: { "line-color": "#0b1220", "line-width": 2.5 },
      });
      readyRef.current = true;
    };

    map.on("load", () => {
      addFogLayers();
    });

    map.on("moveend", () => {
      const center = map.getCenter();
      const point = { lat: center.lat, lon: center.lng };
      if (inIndiaCoverage(point)) onPositionRef.current(point);
    });

    map.on("error", () => {
      onErrorRef.current();
    });

    map.on("click", (event) => {
      const current = fogRef.current;
      const bbox = current?.city.bbox ?? CITY.bbox;
      const rows = current?.grid.rows ?? GRID_ROWS;
      const cols = current?.grid.cols ?? GRID_COLS;
      const index = cellIndexAtPoint(event.lngLat.lat, event.lngLat.lng, bbox, rows, cols);
      if (index !== null) onSelectRef.current(index);
    });

    return () => {
      readyRef.current = false;
      mapRef.current = null;
      map.remove();
    };
  }, [styleUrl]);

  return <div className="map-canvas" ref={containerRef} role="region" aria-label={ariaLabel} />;
}
