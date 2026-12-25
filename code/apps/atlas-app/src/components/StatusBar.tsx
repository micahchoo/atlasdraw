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

import { creditText, documentCredits, metersPerPixel } from "../lib/mapView";
import { scaleBar } from "../lib/scaleBar";
import { useDocument } from "../state/document";
import styles from "../styles/StatusBar.module.css";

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

/**
 * The longest bar, in px, that the footer has room for. On a phone the map
 * credit needs the rest: a longer bar pushes its last line off the screen.
 */
const scaleBarMaxPx = () => Math.min(150, window.innerWidth / 5);

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface StatusBarProps {
  map: maplibregl.Map | null;
  /** Persistence dirty flag — true when there are unsaved changes. */
  dirty?: boolean;
  /** The units of the scale bar. */
  units?: UnitSystem;
}

interface Readout {
  center: { lng: number; lat: number };
  zoom: number;
  metersPerPixel: number;
}

// ---------------------------------------------------------------------------

export function StatusBar({
  map,
  dirty = false,
  units = "metric",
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
      const zoom = map.getZoom();
      setReadout({
        center: { lng: c.lng, lat: c.lat },
        zoom,
        metersPerPixel: metersPerPixel(c.lat, zoom),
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

  const scale =
    readout && scaleBar(readout.metersPerPixel, scaleBarMaxPx(), units);

  return (
    <div className={styles.bar} data-testid="status-bar">
      {readout && scale ? (
        <>
          <span className={styles.scalebar} data-testid="status-bar-scalebar">
            <span
              className={styles.scalebarBar}
              style={{ width: scale.length }}
              aria-hidden="true"
            >
              <i />
              <i />
              <i />
              <i />
            </span>
            <span className={styles.value}>{scale.label}</span>
          </span>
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
