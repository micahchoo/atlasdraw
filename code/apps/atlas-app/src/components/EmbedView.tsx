// SPDX-License-Identifier: AGPL-3.0-only
// EmbedView — the read-only viewer, for share links (/m) and embeds (/embed).
//
// It mounts the editor's map stack without the editor:
//   - the MapLibre basemap (manifest.basemap.id) at the saved camera
//   - the document's data, raster and tile layers (useMapOverlays), opened
//     with the editor's loader (documentIO.loadDocument)
//   - the drawing, in world coordinates, painted as the editor paints it but
//     without the editor (ReadOnlyScene); the camera bridge moves its
//     viewport with the map (useCameraBridge)
//
// `chrome` decides what goes around the map: "minimal" for an iframe embed,
// "share" for a page of its own, with the map's title and a link that opens
// a copy in the editor. That page also has the tools a reader needs
// (ViewerTools) and the key of the map (EmbedLegend).
//
// URL params (lib/embed.ts): lock=1 fixes the camera and turns off the
// attribute popup; legend=1 always shows a legend; view=fit|saved says where the
// camera opens. An /embed fits its content by default; /m opens at the saved
// view if that shows all of it. Unlocked, an /embed uses cooperative gestures (useEmbedCamera), so it
// never takes the page's scroll, and a click on a pin shows its details and
// a click on a feature its attributes (FeaturePopup).

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { MapCanvas, type MapCanvasInitialView } from "@atlasdraw/basemap";
// By its own path: the package index holds the whole editor.
import { ReadOnlyScene } from "@atlasdraw/excalidraw/components/ReadOnlyScene";

import type { ReadOnlySceneAPI } from "@atlasdraw/excalidraw/components/ReadOnlyScene";

import { useMapRef } from "../hooks/useMapRef";
import { useBasemapStyle } from "../hooks/useBasemapStyle";
import { useCameraBridge } from "../hooks/useCameraBridge";
import { useEmbedCamera } from "../hooks/useEmbedCamera";
import { useMapOverlays } from "../hooks/useMapOverlays";
import {
  pinHitOf,
  useFeaturePopup,
  usePopupOnClick,
  type PinHit,
  type PopupMap,
} from "../hooks/useFeaturePopup";
import { creditText, documentCredits } from "../lib/mapView";
import { pinPlaces } from "../lib/pinPlaces";
import {
  contentBox,
  parseEmbedOptions,
  type EmbedOptions,
  type ViewerChrome,
} from "../lib/embed";
import { currentDocument } from "../state/document";
import { droppedMessage, type Admitted } from "../state/documentGate";
import { fromFile, loadDocument } from "../state/documentIO";
import { loadUnitSystem, otherUnits, saveUnitSystem } from "../state/measure";
import { PIN_FINGER_REACH_PX, pinAtPoint } from "../state/pinDetails";

import { getAppConfig } from "../config/app-config";
import { buildRoute, type SharedMap } from "../routes";
import {
  loadShareDocument,
  type ShareLoadResult,
} from "../state/loadShareDocument";
import mapStyles from "../styles/MapEditor.module.css";
import styles from "../styles/EmbedView.module.css";

import { EmbedLegend } from "./EmbedLegend";
import { FeaturePopup } from "./FeaturePopup";
import { MapNotes, NO_STREETS } from "./MapNotes";
import { PrintPage } from "./PrintPage";
import { ScaleBar } from "./ScaleBar";
import { ViewerTools } from "./ViewerTools";

/**
 * How long the map may hold back the CJK font. On a slow phone link (1.6 Mbps)
 * the map needs about 7 s.
 */
const CJK_FONT_WAIT_MS = 10_000;

/** What the first view must show. */
interface EmbedContent {
  box: ReturnType<typeof contentBox>;
  pins?: ReturnType<typeof pinPlaces>["features"];
}

type ViewState = { kind: "loading" } | ShareLoadResult;

export type { ViewerChrome };

export interface EmbedViewProps {
  chrome: ViewerChrome;
  /** The map the link names; null when the link is damaged (routes.ts). */
  map: SharedMap | null;
  /** Test seam — the URL's query string. */
  search?: string;
}

export const EmbedView: React.FC<EmbedViewProps> = ({
  chrome,
  map,
  search,
}) => {
  const [state, setState] = useState<ViewState>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const result = await loadShareDocument(map);
      if (!cancelled) {
        setState(result);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [map]);

  const options = useMemo(
    () => parseEmbedOptions(search ?? window.location.search, chrome),
    [search, chrome],
  );

  if (state.kind === "loading") {
    return <ViewerMessage testid="viewer-loading" title="Loading map…" />;
  }
  if (state.kind === "error") {
    return (
      <ViewerMessage
        testid="viewer-error"
        title="This link does not open"
        body={state.message}
      />
    );
  }
  // The document is in hand before MapCanvas mounts, so the map starts at
  // the saved camera (initialView is read once).
  const canvas = <EmbedCanvas admitted={state.admitted} options={options} />;
  if (chrome === "minimal" || !map) {
    return canvas;
  }
  return (
    <div className={styles.shareRoot}>
      <header className={styles.head} data-testid="viewer-head">
        <span className={styles.wordmark}>ATLASDRAW</span>
        <h1 className={styles.title}>{state.admitted.doc.manifest.title}</h1>
        <span className={styles.spacer} />
        <a
          className={styles.open}
          href={buildRoute({ kind: "editor", open: map })}
        >
          Open in Atlasdraw
        </a>
      </header>
      <div className={styles.stage}>{canvas}</div>
    </div>
  );
};

const EmbedCanvas: React.FC<{
  admitted: Admitted;
  options: EmbedOptions;
}> = ({ admitted, options }) => {
  const doc = admitted.doc;
  const { map, onMapReady } = useMapRef();
  const [api, setApi] = useState<ReadOnlySceneAPI | null>(null);

  // Resolve + apply the authored basemap once the map is up.
  const basemapId = doc.manifest?.basemap?.id ?? "blank";
  const [mapDrawn, setMapDrawn] = useState(false);
  const onDrawn = useCallback(() => setMapDrawn(true), []);
  const streetsMissing = useBasemapStyle(
    map,
    basemapId,
    getAppConfig().allowRemoteBasemaps,
    onDrawn,
  );

  // The CJK font can be 600 KB. The reader has the text in a system font, so
  // the map's tiles go first.
  useEffect(() => {
    if (!api) {
      return;
    }
    if (mapDrawn) {
      api.loadCJKFont();
      return;
    }
    const timer = setTimeout(api.loadCJKFont, CJK_FONT_WAIT_MS);
    return () => clearTimeout(timer);
  }, [api, mapDrawn]);

  // The credit line, as the editor's collar prints it: the basemap's credit
  // (data on its definition) and each visible tile layer's. MapLibre's own
  // control reads the style's sources, which carry none.
  const credit = useMemo(
    () =>
      creditText(
        documentCredits({
          basemap: basemapId,
          overlays: fromFile(admitted).overlays ?? [],
        }),
      ),
    [admitted, basemapId],
  );

  const [units, setUnits] = useState(() => loadUnitSystem());
  const toggleUnits = () => {
    const next = otherUnits(units);
    setUnits(next);
    saveUnitSystem(next);
  };

  // The drawing's viewport follows the map camera.
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);
  useCameraBridge(map, api, layer);

  // Draw the open document's layers and its pins' titles on the map.
  useMapOverlays(map, api);

  // A click on a pin shows its details, and on a feature its attributes,
  // unless the embed is locked.
  const popupMap = map as unknown as PopupMap | null;
  const featurePopup = useFeaturePopup(popupMap);
  const pinHit = useCallback(
    (_place: unknown, point: { x: number; y: number }): PinHit | null => {
      if (!api || !map) {
        return null;
      }
      const { world } = currentDocument().snapshot();
      const el = pinAtPoint(
        map,
        api.getSceneElements(),
        world,
        point,
        PIN_FINGER_REACH_PX,
      );
      return el ? pinHitOf(api, el, world) : null;
    },
    [api, map],
  );
  usePopupOnClick(popupMap, !options.lock, featurePopup, pinHit);

  // Open the document the way the editor opens a file (documentIO): its
  // layers, rasters and drawing. One loader, so the embed shows what the
  // editor shows.
  // What it holds is read once it is open, for the fit.
  const [content, setContent] = useState<EmbedContent>({ box: null });
  useEffect(() => {
    if (!api) {
      return;
    }
    const abort = new AbortController();
    void loadDocument(admitted, api, { signal: abort.signal }).then(
      (opened) => {
        if (opened && !abort.signal.aborted) {
          const doc = opened.snapshot();
          const elements = api.getSceneElements();
          setContent({
            box: contentBox(doc, elements),
            pins: pinPlaces(elements, doc.world).features,
          });
        }
      },
    );
    return () => abort.abort();
  }, [admitted, api]);

  // Which gestures move the map, and where the camera opens.
  const wayBack = useEmbedCamera(map, options, content.box, content.pins);

  const camera = doc.manifest?.camera;
  const initialView: MapCanvasInitialView | undefined = camera
    ? { center: camera.center, zoom: camera.zoom }
    : undefined;

  return (
    <div className={styles.embedRoot} data-testid="viewer-canvas">
      <div className={mapStyles.mapLayer}>
        <MapCanvas
          initialView={initialView}
          onMapReady={onMapReady}
          className={mapStyles.fullSize}
          // The credit line below replaces MapLibre's control.
          hideAttribution
        />
      </div>
      {/* Top layer: the drawing, transparent. pointer-events:none
          (from .excalidrawLayer) so the map underneath stays pannable. */}
      <div ref={setLayer} className={mapStyles.excalidrawLayer}>
        <ReadOnlyScene onAPI={setApi} />
      </div>
      <MapNotes
        notes={[streetsMissing ? NO_STREETS : null, droppedMessage(admitted)]}
      />
      <FeaturePopup popup={featurePopup.popup} onClose={featurePopup.close} />
      <PrintPage map={map} api={api} layer={layer} />
      {(options.legend || !options.framed) && (
        <EmbedLegend
          map={map}
          api={api}
          ownPage={!options.framed}
          always={options.legend}
        />
      )}
      {map && !options.framed && !options.lock && (
        <ViewerTools map={map} units={units} wayBack={wayBack} />
      )}
      <div className={styles.foot}>
        {map && (
          <div className={styles.scale}>
            <ScaleBar
              map={map}
              units={units}
              onToggleUnits={options.framed ? undefined : toggleUnits}
            />
          </div>
        )}
        {credit && (
          <div className={styles.credit} data-testid="viewer-credit">
            {credit}
          </div>
        )}
      </div>
    </div>
  );
};

const ViewerMessage: React.FC<{
  testid: string;
  title: string;
  body?: string;
}> = ({ testid, title, body }) => (
  <div data-testid={testid} className={styles.message}>
    <h2 className={styles.messageTitle}>{title}</h2>
    {body && <p className={styles.messageBody}>{body}</p>}
  </div>
);
