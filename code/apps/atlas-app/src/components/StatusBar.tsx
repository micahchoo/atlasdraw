/**
 * StatusBar — the Collar's bottom marginalia (map-sheet margin readouts).
 *
 * Printed in the collar foot row: segmented scale bar, live center
 * coordinates, basemap attribution, live zoom and the saved state in words.
 * Subscribes to map move events. It names the connection only when there is
 * none, because that is when it is news.
 *
 * Design: printed marginalia, not chrome — mono for data, quiet labels,
 * nothing floats over the plate.
 */

import { useEffect, useState } from "react";

import { creditText, documentCredits } from "../lib/mapView";
import { useDocument } from "../state/document";
import styles from "../styles/StatusBar.module.css";

import { ScaleBar } from "./ScaleBar";

import type { UnitSystem } from "@atlasdraw/tools";
import type * as maplibregl from "maplibre-gl";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmtLng(lng: number): string {
  const abs = Math.abs(lng).toFixed(4);
  return lng < 0 ? `${abs}°W` : `${abs}°E`;
}

function fmtLat(lat: number): string {
  const abs = Math.abs(lat).toFixed(4);
  return lat < 0 ? `${abs}°S` : `${abs}°N`;
}

function fmtZoom(zoom: number): string {
  return zoom.toFixed(1);
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface StatusBarProps {
  map: maplibregl.Map | null;
  /** Persistence dirty flag — true when there are unsaved changes. */
  dirty?: boolean;
  /** The units of the scale bar. */
  units?: UnitSystem;
  onToggleUnits?: () => void;
}

interface Readout {
  center: { lng: number; lat: number };
  zoom: number;
}

// ---------------------------------------------------------------------------

export function StatusBar({
  map,
  dirty = false,
  units = "metric",
  onToggleUnits,
}: StatusBarProps) {
  // The credits of the open document: its basemap's, then each visible tile
  // layer's (lib/mapView#documentCredits, one rule for every surface).
  const basemap = useDocument((s) => s.basemap);
  const overlays = useDocument((s) => s.overlays);
  const [readout, setReadout] = useState<Readout | null>(null);
  const [online, setOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );

  useEffect(() => {
    if (!map) {
      return;
    }

    const update = () => {
      const c = map.getCenter();
      setReadout({
        center: { lng: c.lng, lat: c.lat },
        zoom: map.getZoom(),
      });
    };

    update(); // initial
    map.on("move", update);
    return () => {
      map.off("move", update);
    };
  }, [map]);

  // Online/offline detection — self-host-first offline is a key differentiator.
  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  return (
    <div className={styles.bar} data-testid="status-bar">
      {map && readout ? (
        <>
          <ScaleBar
            map={map}
            units={units}
            onToggleUnits={onToggleUnits}
            testId="status-bar-scalebar"
          />
          <span className={styles.coord} data-testid="status-bar-coords">
            {fmtLat(readout.center.lat)}&ensp;{fmtLng(readout.center.lng)}
          </span>
        </>
      ) : (
        <span className={styles.label}>--</span>
      )}

      <span className={styles.spacer} />

      <span className={styles.attrib} data-testid="status-bar-attribution">
        {creditText(documentCredits({ basemap, overlays }))}
      </span>

      {readout && (
        <span className={styles.zoom} data-testid="status-bar-zoom">
          z {fmtZoom(readout.zoom)}
        </span>
      )}

      {!online && (
        <span className={styles.label} data-testid="status-bar-offline">
          Offline
        </span>
      )}

      <span
        className={styles.saved}
        data-testid="status-bar-saved"
        title={
          dirty
            ? "The last changes are not saved yet"
            : "All changes are saved in this browser"
        }
      >
        {dirty ? "Not saved" : "Saved"}
      </span>
    </div>
  );
}
