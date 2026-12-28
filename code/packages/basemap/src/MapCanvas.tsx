/**
 * MapCanvas — a React shell around a `maplibregl.Map` instance. Creates the
 * map on mount, tears it down on unmount, and calls `onMapReady` once the
 * map's `load` event fires.
 *
 * It holds no basemap catalog, no PMTiles protocol and no style switching;
 * the caller does those (atlas-app's useBasemapStyle).
 *
 * Default style: an empty in-memory MapLibre style (transparent canvas, no
 * tile fetch). Callers set a real style with setStyle() or the `styleUrl`
 * prop. A default that fetches tiles sends a request before the caller's
 * style replaces it, and fails offline.
 *
 * The empty default map draws every frame (`map.repaint`), so that it never
 * goes idle. A caller that sets the real style, or has none to set, must then
 * set `map.repaint = false`.
 *
 * Constraints set at construction:
 *   maxPitch: 0          — the drawing is a flat world map; at pitch 0 it is a
 *                          2D transform of the map
 *                          (docs/architecture/adr/0015-world-coordinates-gate.md)
 *   pitchWithRotate: false
 *   dragRotate: false    — right-drag belongs to Excalidraw's context
 *                          menu, and stays off even when `allowRotation` is
 *                          set. See cameraRotation.ts for the other two.
 */

import React, { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";

import { applyRotationPolicy } from "./cameraRotation";
import { shareTiles } from "./shared-tiles";
import { ALL_LAND, worldLimit } from "./worldLimit";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MapCanvasInitialView {
  /** [longitude, latitude] */
  center: [number, number];
  zoom: number;
}

export interface MapCanvasProps {
  /**
   * MapLibre-compatible style URL or inline StyleSpecification.
   * Defaults to an empty offline style (no tile fetch). Atlas-app supplies
   * the real style with setStyle() after mount (see useBasemapStyle.ts).
   */
  styleUrl?: string | maplibregl.StyleSpecification;

  /**
   * Initial viewport, or the whole world without one. Changes after mount are
   * ignored (map controls its own state).
   */
  initialView?: MapCanvasInitialView;

  /**
   * Called once after the map's `load` event fires.
   * The `Map` instance is stable from this point until unmount.
   */
  onMapReady?: (map: maplibregl.Map) => void;

  /** Applied to the container div. Use for sizing (width/height). */
  className?: string;

  /**
   * Hide MapLibre's floating attribution control. Only set this when the
   * hosting view prints attribution itself (e.g. the editor's Collar
   * marginalia) — attribution must stay visible somewhere.
   */
  hideAttribution?: boolean;

  /**
   * Let the user rotate the camera (two-finger twist, shift+arrows). Off by
   * default, and the default is the safe one: a view earns rotation by
   * shipping a compass, so that a user always has a way back to north. The
   * editor does; the embed and every other MapCanvas
   * caller does not. Mount-time only, like `initialView`.
   */
  allowRotation?: boolean;
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

// Empty offline style — no network fetch, no opaque background. Atlas-app's
// useBasemapStyle replaces it with the active basemap style after mount. The
// background must be transparent: an opaque placeholder shows through behind
// the real style during map.setStyle's transition.
const DEFAULT_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  name: "atlasdraw-empty",
  sources: {},
  layers: [
    {
      id: "background",
      type: "background",
      paint: { "background-color": "rgba(0,0,0,0)" },
    },
  ],
};

// The empty map stops drawing every frame after this time, whatever the caller
// does. Longer than useBasemapStyle waits for a tile index (5 s).
const HOLD_IDLE_MS = 10_000;

/**
 * Throws for the glyphs of a font that no layer of the live style uses;
 * MapLibre then draws those letters itself.
 *
 * Only a tile of the last style asks for one: a worker was still reading it
 * when the style changed. MapLibre sends the request to the new style's glyphs
 * URL, which can lack the font. The first pins do this often: they are on the
 * empty map, in a font that the bundled basemaps do not have.
 */
function refuseOldFont(map: maplibregl.Map, url: string): void {
  const stack = /([^/]+)\/\d+-\d+\.pbf/.exec(url)?.[1];
  const layers = JSON.stringify(map.getStyle()?.layers ?? []);
  if (!stack?.split(",").every((font) => layers.includes(`"${font}"`))) {
    throw new Error(`No layer uses the font of ${url}`);
  }
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * MapCanvas renders a full-size MapLibre GL canvas.
 * It fills its container — apply width/height on the container or via `className`.
 */
export const MapCanvas: React.FC<MapCanvasProps> = ({
  styleUrl = DEFAULT_STYLE,
  initialView,
  onMapReady,
  className,
  hideAttribution,
  allowRotation = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  // Hold the map instance for the unmount cleanup; not exposed via state to
  // avoid triggering re-renders.
  const mapRef = useRef<maplibregl.Map | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    // Guard against React StrictMode double-mount. If a map was already
    // created (from the first mount in dev), remove it before re-creating.
    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }

    // Read when it changes: a read during a camera move forces a layout.
    const measure = () => ({
      width: container.clientWidth,
      height: container.clientHeight,
    });
    let size = measure();
    // This observer only keeps worldLimit's size. MapLibre has its own, which
    // resizes the map and draws it in one step; a map.resize() from here empties
    // the canvas with no draw, and the map vanishes while a panel edge moves.
    // Made before the map: observers run in the order they were made, and
    // MapLibre's calls worldLimit.
    const ro = new ResizeObserver(() => {
      size = measure();
    });
    ro.observe(container);

    const map = new maplibregl.Map({
      container,
      style: styleUrl,
      transformRequest: (url, type) => {
        if (type === "Glyphs") {
          refuseOldFont(map, url);
        }
        return shareTiles(url, type);
      },
      ...(initialView ?? { bounds: ALL_LAND }),
      transformConstrain: worldLimit(() => size),
      // A 2D top-down view: the drawing layer follows the map with a scroll,
      // a zoom and a rotation, and has no perspective
      // (docs/architecture/adr/0015-world-coordinates-gate.md).
      maxPitch: 0,
      pitchWithRotate: false,
      // Right-drag rotation stays off. applyRotationPolicy below handles the
      // other two rotation gestures — they have no construction option that
      // spares pinch-zoom and arrow-key panning.
      dragRotate: false,
      // No preserveDrawingBuffer: export renders its own offscreen map
      // (apps/atlas-app/src/lib/export.ts), so the live map need not keep
      // every frame's buffer.
      // Prevent horizontal world tiling at low zoom — a single world copy
      // avoids the disorienting 1.5x repetition at zoom 0.
      renderWorldCopies: false,
      // Collar shell: the editor prints attribution in its marginalia bar;
      // other views keep MapLibre's floating control. Mount-time only (like
      // initialView — changes after mount are ignored).
      ...(hideAttribution ? { attributionControl: false as const } : {}),
    });

    mapRef.current = map;

    // Until its first "idle", MapLibre draws place names with no wait and no
    // fade. The empty map must not use that up: the names of the first real map
    // would come 0.3 to 0.6 s after its last tile.
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    if (styleUrl === DEFAULT_STYLE) {
      map.repaint = true;
      // From the first frame: an editor in a background tab draws none.
      map.once("render", () => {
        holdTimer = setTimeout(() => {
          map.repaint = false;
        }, HOLD_IDLE_MS);
      });
    }

    applyRotationPolicy(map, allowRotation);

    if (onMapReady) {
      map.once("load", () => {
        onMapReady(map);
      });
    }

    return () => {
      ro.disconnect();
      clearTimeout(holdTimer);
      map.remove();
      mapRef.current = null;
    };
    // Intentionally excluding `initialView`, `onMapReady` and `allowRotation`
    // — initialView and allowRotation are consumed once at construction;
    // onMapReady is a stable callback contract.
    // A styleUrl change after mount is ignored; callers use setStyle().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{ width: "100%", height: "100%" }}
    />
  );
};

export default MapCanvas;
