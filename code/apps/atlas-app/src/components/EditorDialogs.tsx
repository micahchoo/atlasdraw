// SPDX-License-Identifier: AGPL-3.0-only
//
// EditorDialogs: the one dialog the session has open (session/view.ts
// #dialog), mounted at the editor's root. The menu, the palette and the keys
// only set the dialog; this shows it. Mounted outside the main menu, whose
// auto-close would unmount a dialog it held.
//
// Every dialog here is a Modal (components/Modal.tsx). The slot read where
// focus goes back when the dialog opened (view.returnFocus); this hands that
// to the Modal, because by the time it mounts a menu item that opened it is
// gone.

import React, {
  Suspense,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";

import { drawingToFeatureCollection } from "@atlasdraw/tools";

import { paletteCommands, shortcutRows } from "../commands/commands";
import { keyText } from "../commands/keys";
import { useExportPNG } from "../hooks/useExportPNG";
import { exportCompositeDataURL } from "../lib/export";
import { captureView, type MapView } from "../lib/mapView";
import { elementsInView, exportLegendEntries } from "../lib/legend";
import { pinNotes, type PinNote } from "../lib/pinNotes";
import {
  geoJsonExportFile,
  type GeoJsonExportOptions,
} from "../lib/dataLayerExport";
import { downloadBlob } from "../lib/download";
import { fitMapToLayer } from "../lib/fitMapToContent";
import { saveMap } from "../session/fileActions";
import { returnFocusTo } from "../session/focusReturn";
import { showPlace } from "../session/places";
import { usePersistence, useSession, useView } from "../session/SessionContext";
import { annotationRows } from "../state/annotations";
import { liveCamera, toFile } from "../state/documentIO";

import { ConfirmDialog } from "./ConfirmDialog";
import { KeyboardShortcuts } from "./KeyboardShortcuts";
import { ReturnFocusContext } from "./Modal";
import { MyMapsDialog } from "./MyMapsDialog";
import { PinDetailsDialog } from "./PinDetailsDialog";
import { QuickActions, type QuickAction } from "./QuickActions";
import { ShareDialog } from "./ShareDialog";

import type { LayerLegendEntry } from "../lib/print-pdf";

/** In place of a dialog whose code did not load: say so, and close the slot. */
function NotLoaded() {
  const session = useSession();
  const opener = useContext(ReturnFocusContext);
  useEffect(() => {
    const { dialog, closeDialog } = session.view.getState();
    if (!dialog) {
      // StrictMode runs an effect twice; the first run closed the slot.
      return;
    }
    session.notify.error(
      "This window did not load. Check your connection, then reload the page.",
    );
    closeDialog();
    // No Modal opened here to give the focus back.
    returnFocusTo(opener);
  }, [session, opener]);
  return null;
}

/**
 * A dialog whose code stays out of the boot chunk. `load` fetches it before
 * it is needed. It asks once and keeps the answer, a failure too: only a
 * reload tries a failed file again, and Vite would open a dialog whose CSS
 * failed the first time without that CSS.
 *
 * Once the code is there, `Dialog` renders it directly. `lazy` waits on its
 * first render even for code that has loaded, and React then holds the dialog
 * back for 300 ms.
 */
function later<P extends object>(
  importDialog: () => Promise<React.ComponentType<P>>,
) {
  let asked: Promise<React.ComponentType<P>> | undefined;
  let loaded: React.ComponentType<P> | undefined;
  const load = (): Promise<React.ComponentType<P>> =>
    (asked ??= importDialog()
      .catch(() => NotLoaded)
      .then((dialog) => (loaded = dialog)));
  const Lazy = lazy(async () => ({ default: await load() }));
  function Dialog(props: P) {
    // Picked once: a change while the dialog is open would mount it again.
    const [View] = useState<React.ComponentType<P>>(() => loaded ?? Lazy);
    return <View {...props} />;
  }
  return { load, Dialog };
}

// Each is small (ExportDialog loads pdf-lib only when a PDF is made), so when
// one is opened before its code is there, the fallback is nothing.
const about = later(() => import("./AboutDialog").then((m) => m.AboutDialog));
const exporter = later(() =>
  import("./ExportDialog").then((m) => m.ExportDialog),
);
const table = later(() =>
  import("./AttributeTable").then((m) => m.AttributeTable),
);
const AboutDialog = about.Dialog;
const ExportDialog = exporter.Dialog;
const AttributeTable = table.Dialog;

/**
 * Fetch the dialogs when the browser is idle. A tab stays open across a deploy,
 * which removes the files it would ask for later, and across a lost connection.
 */
function useDialogsWhenIdle(): void {
  useEffect(() => {
    const load = () => {
      for (const dialog of [about, exporter, table]) {
        void dialog.load();
      }
    };
    // Safari has no requestIdleCallback.
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(load, { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(load, 2000);
    return () => window.clearTimeout(id);
  }, []);
}

export function EditorDialogs() {
  const session = useSession();
  const dialog = useView((s) => s.dialog);
  const map = useView((s) => s.map);
  const api = useView((s) => s.api);
  const background = useView((s) => s.mapBackground);
  const units = useView((s) => s.units);
  const close = useView((s) => s.closeDialog);
  const returnFocus = useView((s) => s.returnFocus);
  const readOnly = usePersistence((s) => s.readOnly);
  useDialogsWhenIdle();

  const exportPNG = useExportPNG(map, api, background, session.notify);

  const exportGeoJSON = useCallback(
    (opts: GeoJsonExportOptions) => {
      if (!api) {
        return;
      }
      const state = session.store.getState().doc.snapshot();
      // The drawn shapes, then the data layers; the drawing's converter
      // never sees a data layer.
      const fc = drawingToFeatureCollection(
        api.getSceneElements(),
        state.world,
      );
      const file = geoJsonExportFile(fc, state, opts);
      downloadBlob(new Blob([file.text], { type: file.type }), file.fileName);
    },
    [api, session],
  );

  // The live map as one value: camera, bearing, size, frame and credits.
  const capture = useCallback(
    (): MapView | null =>
      map ? captureView(map, session.store.getState().doc.snapshot()) : null,
    [map, session],
  );

  // The PDF's picture is the same composite the PNG export makes, so the two
  // formats agree about what an export holds. The map's own canvas has no
  // drawn shapes on it. The page prints the credit as text, so the image
  // carries none.
  const mapImage = useCallback(
    async (view: MapView, pixelRatio: number): Promise<string> => {
      if (!map || !api) {
        throw new Error("The map is not ready. Try again in a moment.");
      }
      return exportCompositeDataURL(map, api, view, {
        pixelRatio,
        backgroundColor: background,
        credit: false,
      });
    },
    [map, api, background],
  );

  // The legend describes the exported page: a hidden layer, or a layer with
  // nothing in this view, is left out. Read at export time, like the image.
  const legend = useCallback((): LayerLegendEntry[] => {
    if (!map || !api) {
      return [];
    }
    const { overlays } = session.store.getState().doc.snapshot();
    return exportLegendEntries(
      [...annotationRows(api.getSceneElements()), ...overlays],
      map,
      api,
    );
  }, [map, api, session]);

  const notes = useCallback(
    (): PinNote[] => (map && api ? pinNotes(elementsInView(map, api)) : []),
    [map, api],
  );

  const paletteActions = (): QuickAction[] =>
    paletteCommands(session).map((c) => ({
      id: c.id,
      label: c.label,
      category: c.group,
      hint: c.keys?.[0] ? keyText(c.keys[0]) : undefined,
      keywords: c.keywords ? [...c.keywords] : undefined,
      onSelect: () => c.run(session),
    }));

  if (!dialog) {
    return null;
  }
  return (
    <ReturnFocusContext.Provider value={returnFocus}>
      {shown()}
    </ReturnFocusContext.Provider>
  );

  function shown(): React.ReactNode {
    if (!dialog) {
      return null;
    }
    switch (dialog.kind) {
      case "palette":
        return (
          <QuickActions
            actions={paletteActions()}
            onPlace={(hit) => showPlace(session, { ...hit, name: hit.label })}
            onClose={close}
          />
        );
      case "shortcuts":
        return <KeyboardShortcuts rows={shortcutRows()} onClose={close} />;
      case "confirm":
        return (
          <ConfirmDialog
            title={dialog.title}
            body={dialog.body}
            confirmLabel={dialog.confirmLabel}
            cancelLabel={dialog.cancelLabel}
            tone={dialog.tone}
            onConfirm={() => dialog.answer(true)}
            onCancel={() => dialog.answer(false)}
          />
        );
      case "about":
        return (
          <Suspense fallback={null}>
            <AboutDialog onCloseRequest={close} />
          </Suspense>
        );
      case "export":
        return (
          <Suspense fallback={null}>
            <ExportDialog
              initialFormat={dialog.format}
              onCloseRequest={close}
              onExportPNG={exportPNG}
              onExportGeoJSON={exportGeoJSON}
              onExportAtlasdraw={() => void saveMap(session, session.notify)}
              captureView={capture}
              renderImage={mapImage}
              getLegendEntries={legend}
              getPinNotes={notes}
              units={units}
            />
          </Suspense>
        );
      case "attribute-table":
        return (
          <Suspense fallback={null}>
            <AttributeTable
              layerId={dialog.layerId}
              onClose={close}
              // The dialog covers the map, so a zoom closes it to show the
              // feature.
              onZoom={(feature) => {
                if (
                  fitMapToLayer(map, {
                    type: "FeatureCollection",
                    features: [feature],
                  })
                ) {
                  close();
                }
              }}
            />
          </Suspense>
        );
      case "pin-details":
        return api ? (
          <PinDetailsDialog
            api={api}
            pinId={dialog.pinId}
            dropped={dialog.dropped}
            readOnly={readOnly}
            onClose={close}
          />
        ) : null;
      case "my-maps":
        return api ? (
          <MyMapsDialog
            excalidrawAPI={api}
            map={map}
            persistence={session.persistence}
            history={session.history}
            notify={session.notify}
            onClose={close}
          />
        ) : null;
      case "share":
        return api ? (
          <ShareDialog
            onCloseRequest={close}
            getDoc={() =>
              toFile(session.store.getState().doc, undefined, liveCamera(map))
            }
            onSaveFile={() => void saveMap(session, session.notify)}
          />
        ) : null;
    }
  }
}
