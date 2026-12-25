// SPDX-License-Identifier: AGPL-3.0-only
//
// EmbedLegend — the key of a shared map. An embed shows it when its author
// asks (legend=1). The map's own page (/m) shows it by itself when a color or
// a size means something, because the reader has no other way to learn it.
//
// It lists the visible layers that have something in view, each with its
// colour (lib/legend.ts), what the size of a dot means, and the shapes that
// have a name. A generated name says nothing, and the map shows the title of
// a pin beside it. It reads the view again each time the map settles
// (`idle`), so it follows the reader's pans and zooms. A <details> element,
// so a reader can close it over the map; on a phone the page starts with it
// closed.

import { useEffect, useState } from "react";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";

import {
  exportLegendEntries,
  hasClasses,
  hasSize,
  type DataSource,
  type LegendMapSurface,
} from "../lib/legend";
import { isPhoneScreen } from "../lib/phoneScreen";
import { annotationRows } from "../state/annotations";
import { useDocument, type OverlayEntry } from "../state/document";
import { isPin } from "../state/pinDetails";
import styles from "../styles/EmbedView.module.css";

import type { LayerLegendEntry } from "../lib/print-pdf";

export type LegendMap = LegendMapSurface & {
  on(type: "idle", listener: () => void): unknown;
  off(type: "idle", listener: () => void): unknown;
};

/** A color or a size on the map stands for something. */
function hasMeaning(overlays: readonly OverlayEntry[]): boolean {
  const layers = overlays.filter(
    (e): e is DataSource => e.kind === "data" && e.visible,
  );
  return layers.length > 1 || layers.some((l) => hasSize(l) || hasClasses(l));
}

export function EmbedLegend({
  map,
  api,
  ownPage = false,
  always = !ownPage,
}: {
  map: LegendMap | null;
  api: Pick<ExcalidrawImperativeAPI, "getSceneElements" | "getAppState"> | null;
  /** On the map's own page, not in a frame. */
  ownPage?: boolean;
  /** Show it even when no color or size has a meaning. */
  always?: boolean;
}) {
  const overlays = useDocument((s) => s.overlays);
  const [entries, setEntries] = useState<LayerLegendEntry[]>([]);
  // Read once: a <details> is the reader's after that.
  const [startsOpen] = useState(() => !(ownPage && isPhoneScreen()));

  useEffect(() => {
    if (!map || !api) {
      return;
    }
    let last = "";
    const update = () => {
      const shapes = api.getSceneElements().filter((el) => !isPin(el));
      const next = exportLegendEntries(
        [...annotationRows(shapes), ...overlays],
        map,
        api,
      );
      // `idle` follows every frame that settles; a render per idle is waste.
      const key = JSON.stringify(next);
      if (key !== last) {
        last = key;
        setEntries(next);
      }
    };
    update();
    map.on("idle", update);
    return () => {
      map.off("idle", update);
    };
  }, [map, api, overlays]);

  if (entries.length === 0 || !(always || hasMeaning(overlays))) {
    return null;
  }
  return (
    <details
      className={styles.legend}
      open={startsOpen}
      data-testid="embed-legend"
    >
      <summary className={styles.legendTitle}>
        {ownPage ? "Key" : "Legend"}
      </summary>
      <ul className={styles.legendList}>
        {entries.map((e) =>
          e.dots ? (
            <SizeRow key={e.id} dots={e.dots} />
          ) : (
            <li key={e.id} className={styles.legendRow}>
              {e.color && (
                <span
                  className={styles.legendSwatch}
                  // The layer's own colour: a runtime value.
                  style={{ background: e.color }}
                  aria-hidden="true"
                />
              )}
              {e.name}
            </li>
          ),
        )}
      </ul>
    </details>
  );
}

/** The smallest and the largest dot, as big as on the map, and their numbers. */
function SizeRow({ dots }: { dots: NonNullable<LayerLegendEntry["dots"]> }) {
  const dot = (radius: number, value: number) => (
    <>
      <span
        className={styles.legendDot}
        style={{ width: radius * 2, height: radius * 2 }}
        aria-hidden="true"
      />
      {value.toLocaleString("en-US")}
    </>
  );
  return (
    <li className={styles.legendSize} data-testid="legend-size">
      {dots.title}
      <span className={styles.legendRow}>
        {dot(dots.minRadius, dots.min)}
        <span aria-hidden="true">–</span>
        {dot(dots.maxRadius, dots.max)}
      </span>
    </li>
  );
}
