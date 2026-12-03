import { useEffect, useRef, useState } from "react";
import Chevron from "./Chevron";
import type maplibregl from "maplibre-gl";

interface LayerControlsProps {
  map: maplibregl.Map | null;
  poisVisible: boolean;
  onTogglePois: () => void;
  poiCount: number;
  locationsVisible: boolean;
  onToggleLocations: () => void;
  /** Start collapsed — the expanded checklist covers a fair chunk of the bottom-left map (and any
   * pins/labels under it), so both mobile and desktop now open with just the pill. */
  defaultMinimized?: boolean;
  /** The walk in season right now, offered as the first row (null out of season or while it is
   * open). This is the way back to a walk for anyone who answered its invitation "later" or "never". */
  seasonalWalk?: { title: string; emoji: string; onOpen: () => void } | null;
}

type LayerCategory = "roads" | "places" | "regions" | "boundaries";

const CATEGORY_LABELS: Record<LayerCategory, string> = {
  roads: "Roads",
  places: "Cities & Towns",
  regions: "Countries & Regions",
  boundaries: "National Boundaries",
};

const CATEGORY_ORDER: LayerCategory[] = ["roads", "places", "regions", "boundaries"];

const DEFAULT_VISIBLE: Record<LayerCategory, boolean> = {
  roads: false,
  places: true,
  regions: true,
  boundaries: true,
};

/**
 * Categorize a style layer using OpenMapTiles/OpenFreeMap naming conventions.
 * Points-of-interest (generic modern amenities like cafes/shops) aren't relevant to
 * biblical geography, so they're always kept hidden rather than exposed as a toggle.
 */
function categorize(layerId: string, layerType: string): LayerCategory | null {
  const id = layerId.toLowerCase();

  if (id.includes("boundary") || id.includes("border")) return "boundaries";
  if (id.includes("poi")) return null;

  const isRoad =
    id.includes("road") ||
    id.includes("bridge") ||
    id.includes("tunnel") ||
    id.includes("street") ||
    id.includes("motorway") ||
    id.includes("highway") ||
    id.includes("transportation");

  if (layerType === "symbol") {
    // Country/state-scale name labels stay visible independently of small-place labels.
    if (id.includes("country") || id.includes("state")) return "regions";
    if (isRoad) return "roads";
    if (
      id.includes("label") ||
      id.includes("place") ||
      id.includes("city") ||
      id.includes("town") ||
      id.includes("village") ||
      id.includes("airport")
    ) {
      return "places";
    }
    return null;
  }

  if (isRoad) return "roads";
  return null;
}

/** Layer ids that are always hidden, regardless of any toggle (POI icons: cafes, shops, etc.). */
function isAlwaysHidden(layerId: string): boolean {
  return layerId.toLowerCase().includes("poi");
}

const EMPTY_GROUPS: Record<LayerCategory, string[]> = {
  roads: [],
  places: [],
  regions: [],
  boundaries: [],
};

/** Miniature of MapView's teardrop pin SVG, tinted via the shared --pin-* color variables (App.css). */
function LegendPin({ colorVar }: { colorVar: string }) {
  return (
    <svg className="map-legend-swatch" width="14" height="18" viewBox="0 0 28 36" aria-hidden="true">
      <path
        d="M14 34C14 34 4 20 4 12C4 6.5 8.5 2 14 2C19.5 2 24 6.5 24 12C24 20 14 34 14 34Z"
        fill={`var(${colorVar})`}
      />
      <circle cx="14" cy="12" r="4.5" fill="#ffffff" />
    </svg>
  );
}

export default function LayerControls({
  map,
  poisVisible,
  onTogglePois,
  poiCount,
  locationsVisible,
  onToggleLocations,
  defaultMinimized = false,
  seasonalWalk = null,
}: LayerControlsProps) {
  const [groups, setGroups] = useState<Record<LayerCategory, string[]>>(EMPTY_GROUPS);
  const [visible, setVisible] = useState<Record<LayerCategory, boolean>>(DEFAULT_VISIBLE);
  const [minimized, setMinimized] = useState(defaultMinimized);
  const [legendOpen, setLegendOpen] = useState(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  useEffect(() => {
    if (!map) return;

    const build = () => {
      const style = map.getStyle();
      const layers = style?.layers ?? [];
      if (layers.length === 0) return;
      const next: Record<LayerCategory, string[]> = { roads: [], places: [], regions: [], boundaries: [] };
      layers.forEach((layer) => {
        if (isAlwaysHidden(layer.id)) {
          if (map.getLayer(layer.id)) {
            map.setLayoutProperty(layer.id, "visibility", "none");
          }
          return;
        }
        const category = categorize(layer.id, layer.type);
        if (category) next[category].push(layer.id);
      });
      // Newly-discovered layers (e.g. on a later "styledata" pass) must match
      // the current toggle state, not the style's built-in default visibility.
      CATEGORY_ORDER.forEach((category) => {
        const shouldShow = visibleRef.current[category];
        next[category].forEach((id) => {
          if (map.getLayer(id)) {
            map.setLayoutProperty(id, "visibility", shouldShow ? "visible" : "none");
          }
        });
      });
      setGroups(next);
    };

    // The style can report isStyleLoaded()/fire "styledata" before all layers are
    // registered, so keep listening until a build actually finds layers.
    build();
    map.on("styledata", build);
    return () => {
      map.off("styledata", build);
    };
  }, [map]);

  const toggle = (category: LayerCategory) => {
    if (!map) return;
    const nextVisible = !visible[category];
    groups[category].forEach((id) => {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, "visibility", nextVisible ? "visible" : "none");
      }
    });
    setVisible((v) => ({ ...v, [category]: nextVisible }));
  };

  return (
    <div className={`layer-controls ${minimized ? "layer-controls-minimized" : ""}`}>
      <div className="layer-controls-header">
        <h3>Options</h3>
        <button
          type="button"
          className="layer-controls-minimize"
          onClick={() => setMinimized((m) => !m)}
          aria-label={minimized ? "Expand options" : "Minimize options"}
          title={minimized ? "Expand options" : "Minimize options"}
        >
          {minimized ? "+" : "−"}
        </button>
      </div>
      {!minimized && (
        <>
          {seasonalWalk && (
            <button
              type="button"
              className="layer-walk-start"
              onClick={() => {
                // Fold Options away so it does not sit over the walk's first stops.
                setMinimized(true);
                seasonalWalk.onOpen();
              }}
            >
              <span aria-hidden="true">{seasonalWalk.emoji}</span>
              <span>
                Seasonal walk: <strong>{seasonalWalk.title}</strong>
              </span>
            </button>
          )}
          {CATEGORY_ORDER.every((category) => groups[category].length === 0) && (
            <p className="layer-controls-loading">Loading map layers…</p>
          )}
          {CATEGORY_ORDER.map((category) => (
            <label key={category} className="layer-toggle">
              <input
                type="checkbox"
                checked={visible[category]}
                disabled={groups[category].length === 0}
                onChange={() => toggle(category)}
              />
              {CATEGORY_LABELS[category]}
            </label>
          ))}
          <label className="layer-toggle layer-toggle-poi">
            <input
              type="checkbox"
              checked={locationsVisible}
              onChange={onToggleLocations}
            />
            Geographical Locations
          </label>
          <label className="layer-toggle">
            <input
              type="checkbox"
              checked={poisVisible}
              disabled={poiCount === 0}
              onChange={onTogglePois}
            />
            Points of Interest
          </label>
          <button
            type="button"
            className="legend-toggle"
            onClick={() => setLegendOpen((o) => !o)}
            aria-expanded={legendOpen}
          >
            Legend
            <Chevron open={legendOpen} />
          </button>
          {legendOpen && (
            <div className="map-legend">
              <div className="map-legend-row">
                <LegendPin colorVar="--pin-city" />
                <span>City or town</span>
              </div>
              <div className="map-legend-row">
                <LegendPin colorVar="--pin-region" />
                <span>Region, province, or nation</span>
              </div>
              <div className="map-legend-row">
                <LegendPin colorVar="--pin-water" />
                <span>Sea or river</span>
              </div>
              <div className="map-legend-row">
                <LegendPin colorVar="--pin-terrain" />
                <span>Mountain or island</span>
              </div>
              <div className="map-legend-row">
                <svg className="map-legend-swatch" width="14" height="14" viewBox="0 0 18 18" aria-hidden="true">
                  <circle cx="9" cy="9" r="6.5" fill="var(--pin-poi)" stroke="#ffffff" strokeWidth="2" />
                </svg>
                <span>Point of interest (archaeological site)</span>
              </div>
              <div className="map-legend-row">
                <LegendPin colorVar="--pin-selected" />
                <span>Selected place</span>
              </div>
              <div className="map-legend-row">
                <span className="map-legend-cluster" aria-hidden="true">
                  5
                </span>
                <span>Several places — click to zoom in</span>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
