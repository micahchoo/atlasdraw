// SPDX-License-Identifier: AGPL-3.0-only
//
// ScaleBar — the segmented scale bar of a printed map, with its length. It
// follows the live map. The editor's footer and the shared view show it, as a
// button that switches the units; in an embed it only shows the scale.

import { useEffect, useReducer } from "react";

import { metersPerPixel } from "../lib/mapView";
import { scaleBar } from "../lib/scaleBar";
import styles from "../styles/ScaleBar.module.css";

import type { UnitSystem } from "@atlasdraw/tools";
import type * as maplibregl from "maplibre-gl";

/**
 * The longest bar, in px. On a phone the map credit beside it needs the
 * rest: a longer bar pushes the credit's last line off the screen.
 */
const maxPx = () => Math.min(150, window.innerWidth / 5);

interface ScaleBarProps {
  map: Pick<maplibregl.Map, "getCenter" | "getZoom" | "on" | "off">;
  units: UnitSystem;
  /** Switch metric and imperial. Absent: the bar is not a button. */
  onToggleUnits?: () => void;
  testId?: string;
}

export function ScaleBar({
  map,
  units,
  onToggleUnits,
  testId = "scale-bar",
}: ScaleBarProps) {
  // The map holds the camera: read it again when it moves.
  const [, moved] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    map.on("move", moved);
    return () => {
      map.off("move", moved);
    };
  }, [map]);

  const scale = scaleBar(
    metersPerPixel(map.getCenter().lat, map.getZoom()),
    maxPx(),
    units,
  );
  const content = (
    <>
      <span
        className={styles.bar}
        style={{ width: scale.length }}
        aria-hidden="true"
      >
        <i />
        <i />
        <i />
        <i />
      </span>
      {scale.label}
    </>
  );
  if (!onToggleUnits) {
    return (
      <span className={styles.scalebar} data-testid={testId}>
        {content}
      </span>
    );
  }
  const change = `Switch to ${units === "metric" ? "miles" : "kilometers"}`;
  return (
    <button
      type="button"
      className={[styles.scalebar, styles.button].join(" ")}
      onClick={onToggleUnits}
      aria-label={`Scale ${scale.label}. ${change}`}
      title={change}
      data-testid={testId}
    >
      {content}
    </button>
  );
}
