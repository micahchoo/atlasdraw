// SPDX-License-Identifier: AGPL-3.0-only
//
// PrintPage — what the browser's own Print puts on paper: the map with its
// pins and titles, the map's name, the notes and the credit. No buttons.
//
// The live page cannot print. The browser lays it out again at the paper's
// width; the map and the drawing then have the wrong size, and the map's
// WebGL buffer is already empty. The browser waits for nothing after
// `beforeprint`, so all of this is done inside that event: one still picture,
// copied from the two canvases on the screen. It has the screen's detail. The
// PDF of the editor (lib/print-pdf.ts) draws the map again at 300 dpi.

import { useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";

import { elementsInView } from "../lib/legend";
import { captureView, creditText, type MapView } from "../lib/mapView";
import { pinNotes, type PinNote } from "../lib/pinNotes";
import { currentDocument } from "../state/document";
import styles from "../styles/PrintPage.module.css";

import type * as maplibregl from "maplibre-gl";

interface Paper {
  title: string;
  view: MapView;
  notes: PinNote[];
}

export function PrintPage({
  map,
  api,
  layer,
}: {
  map: maplibregl.Map | null;
  api: Pick<ExcalidrawImperativeAPI, "getSceneElements" | "getAppState"> | null;
  /** The element that holds the drawing's canvases. */
  layer: HTMLElement | null;
}) {
  const [paper, setPaper] = useState<Paper | null>(null);
  const picture = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!map || !api || !layer) {
      return;
    }
    const before = () => {
      const doc = currentDocument().snapshot();
      const view = captureView(map, doc);
      const notes = pinNotes(elementsInView(map, api));
      flushSync(() => setPaper({ title: doc.title, view, notes }));
      copyScreen(picture.current!, map, layer, view.bearing);
    };
    const after = () => setPaper(null);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, [map, api, layer]);

  if (!paper) {
    return null;
  }
  const { title, view, notes } = paper;
  return createPortal(
    <div className={styles.paper} data-testid="print-page">
      <h1 className={styles.title}>{title}</h1>
      <canvas
        ref={picture}
        className={styles.picture}
        // The view's own proportions: a runtime value.
        style={{
          ["--view-ratio" as string]: view.size.width / view.size.height,
        }}
      />
      <p className={styles.credit}>{creditText(view.credits)}</p>
      {notes.length > 0 && (
        <ul className={styles.notes}>
          {notes.map((n) => (
            <li key={n.id} className={styles.note}>
              <strong>
                <span
                  className={styles.dot}
                  // The pin's own color: a runtime value.
                  style={{ background: n.color }}
                />
                {n.title}
              </strong>
              {n.note && <p className={styles.words}>{n.note}</p>}
              {n.link && <p className={styles.words}>{n.link}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>,
    document.body,
  );
}

/** Copy the map and the drawing over it, as the screen shows them. */
function copyScreen(
  into: HTMLCanvasElement,
  map: maplibregl.Map,
  layer: HTMLElement,
  bearing: number,
): void {
  // The map draws now, in this task: its buffer is empty after the next frame.
  map.redraw();
  const base = map.getCanvas();
  into.width = base.width;
  into.height = base.height;
  const ink = into.getContext("2d")!;
  ink.drawImage(base, 0, 0);
  const drawing = layer.querySelector<HTMLCanvasElement>(
    "canvas.excalidraw__canvas.static",
  );
  if (!drawing) {
    return;
  }
  // Both canvases have the same top left corner, and the drawing is turned
  // about the middle of the map (hooks/useCameraBridge.ts).
  const x = base.clientWidth / 2;
  const y = base.clientHeight / 2;
  const dots = base.width / base.clientWidth;
  ink.scale(dots, dots);
  ink.translate(x, y);
  ink.rotate((-bearing * Math.PI) / 180);
  ink.drawImage(drawing, -x, -y, drawing.clientWidth, drawing.clientHeight);
}
