// SPDX-License-Identifier: AGPL-3.0-only
//
// useDataFileImport — data files dropped or picked become document layers.
//
// Two ways in, one pipeline:
//   1. Drag and drop: capture-phase listeners on the root take data files
//      (.geojson, .json, .csv, .zip, .kml, .kmz, .gpx, GeoTIFF) before
//      Excalidraw's handler sees them. Other files pass through, for
//      Excalidraw's own image drops. Every data file of a drop
//      is imported, one after another.
//   2. The "Import data…" command calls `importFiles(files)`. Each picked
//      file in a format the app cannot read gets its own message.
//
// The parse runs in a Web Worker (lib/importClient), with a size limit, a
// progress toast and a Cancel button. The result is a document command; the
// map overlays draw it. Nothing here writes the map.
//
// An import belongs to the map it was started in. An address lookup can take
// minutes, and the user can open another map meanwhile: then the import
// stops, and no more addresses are sent. A read-only tab imports nothing.

import { useCallback, useEffect } from "react";

import { defaultLayerStyle } from "@atlasdraw/basemap";

import type { LngLatBox } from "@atlasdraw/geo";

import { getAppConfig } from "../config/app-config";

import { useToast } from "../components/ToastProvider";

import {
  detectFormat,
  SUPPORTED_FORMATS,
  type ImportFormat,
} from "../lib/importFormat";

import { READ_ONLY_REASON } from "../state/persistenceState";

import { importFileOffThread, isImportCancelled } from "../lib/importClient";
import { computeFeatureCollectionBounds } from "../lib/fitMapToContent";

import type { ImportOutcome, ImportProgress } from "../lib/importPipeline";
import type { Question } from "../session/view";

import type { FeatureCollection } from "geojson";
import type {
  LayerProvenance,
  LayerStyle,
  RasterCorners,
} from "../state/document";

/**
 * Formats the app does not read yet, as opposed to files that are not data.
 * Only the wording depends on it: "not supported yet" tells the user the file
 * is fine.
 */
const KNOWN_UNBUILT: ReadonlyArray<{ exts: string[]; label: string }> = [
  { exts: [".gpkg"], label: "GeoPackage" },
];

function unbuiltFormatLabel(fileName: string): string | null {
  const name = fileName.toLowerCase();
  for (const { exts, label } of KNOWN_UNBUILT) {
    if (exts.some((e) => name.endsWith(e))) {
      return label;
    }
  }
  return null;
}

function progressText(fileName: string, progress: ImportProgress): string {
  switch (progress.phase) {
    case "reading":
      return `Reading ${fileName}…`;
    case "parsing":
      return `Reading the data in ${fileName}…`;
    case "geocoding":
      return `Finding addresses in ${fileName}: ${progress.done ?? 0} of ${
        progress.total ?? 0
      }…`;
    case "encoding":
      return `Preparing the image from ${fileName}…`;
  }
}

/** The lng/lat box of a raster's corners. */
function boxOfCorners(corners: RasterCorners): LngLatBox {
  const lngs = corners.map(([lng]) => lng);
  const lats = corners.map(([, lat]) => lat);
  return {
    west: Math.min(...lngs),
    east: Math.max(...lngs),
    south: Math.min(...lats),
    north: Math.max(...lats),
  };
}

function union(a: LngLatBox | null, b: LngLatBox | null): LngLatBox | null {
  if (!a || !b) {
    return a ?? b;
  }
  return {
    west: Math.min(a.west, b.west),
    south: Math.min(a.south, b.south),
    east: Math.max(a.east, b.east),
    north: Math.max(a.north, b.north),
  };
}

export interface UseDataFileImportResult {
  /** Import the files the user picked. An unknown format gets a message. */
  importFiles: (files: File[]) => void;
}

export function useDataFileImport(
  rootRef: React.RefObject<HTMLDivElement | null>,
  addDataLayer: (opts: {
    id: string;
    fc: FeatureCollection;
    label: string;
    style: LayerStyle;
    provenance?: LayerProvenance;
  }) => void,
  /**
   * Called once after the last file of an import, never when no file added a
   * layer, with the lng/lat box of all it added (null when nothing has a
   * position). The editor fits the camera on it and, except on a phone, opens
   * the sheet panel.
   */
  onImported?: (box: LngLatBox | null) => void,
  addRasterLayer?: (opts: {
    id: string;
    label: string;
    corners: RasterCorners;
    imageKey: string;
    /** The decoded PNG; the document keeps it and saves it. */
    image: Blob;
    provenance?: LayerProvenance;
  }) => void,
  /**
   * Ask the user a question. A file with addresses and no coordinates needs
   * a search service, and a list of addresses can be private: it is sent
   * only after a yes. Without `ask`, never.
   */
  ask?: (question: Question) => Promise<boolean>,
  /** Calls back when the user opens another map, until unsubscribed. */
  onMapLeft?: (listener: () => void) => () => void,
  /** True while this tab must not change the map: another tab holds it. */
  isReadOnly?: () => boolean,
): UseDataFileImportResult {
  const toast = useToast();

  /**
   * One try, with a progress toast. Null: cancelled or broken, and said; or
   * the user left the map, which `runAll` says.
   */
  const attempt = useCallback(
    async (
      file: File,
      format: ImportFormat,
      left: AbortSignal,
      geocoderEndpoint?: string,
    ): Promise<ImportOutcome | null> => {
      const abort = new AbortController();
      const stop = () => abort.abort();
      left.addEventListener("abort", stop);
      const status = toast.progress(`Reading ${file.name}…`, stop);
      try {
        return await importFileOffThread(file, format, {
          signal: abort.signal,
          geocoderEndpoint,
          onProgress: (p) => status.update(progressText(file.name, p)),
        });
      } catch (err) {
        if (isImportCancelled(err)) {
          if (!left.aborted) {
            toast.info(`${file.name}: import cancelled`);
          }
        } else {
          console.error("[import] failed unexpectedly:", err);
          toast.error(`${file.name}: import failed unexpectedly`);
        }
        return null;
      } finally {
        left.removeEventListener("abort", stop);
        status.close();
      }
    },
    [toast],
  );

  /**
   * Import one file. False when the user left the map, or another tab took
   * it, before it was in.
   */
  const runOne = useCallback(
    async (
      file: File,
      format: ImportFormat,
      left: AbortSignal,
      added: (box: LngLatBox | null) => void,
    ): Promise<boolean> => {
      let outcome = await attempt(file, format, left);
      const lookup = getAppConfig().geocoder?.endpoint;
      if (outcome && !outcome.ok && outcome.onlyAddresses && lookup && ask) {
        const yes = await ask({
          title: "Look up the addresses?",
          body: `${
            file.name
          } has addresses but no coordinates. To put them on the map, Atlasdraw must send every address in it, with the city, state, postcode and country if the file has them, to ${
            new URL(lookup).host
          }, a public search service.`,
          confirmLabel: "Send the addresses",
        });
        if (!yes) {
          return true;
        }
        if (left.aborted || isReadOnly?.()) {
          return false;
        }
        outcome = await attempt(file, format, left, lookup);
      }
      if (left.aborted || isReadOnly?.()) {
        return false;
      }
      if (!outcome) {
        return true;
      }

      if (!outcome.ok) {
        toast.error(outcome.message);
        return true;
      }
      if (outcome.kind === "raster") {
        const id = `rl:${crypto.randomUUID()}`;
        addRasterLayer?.({
          id,
          label: file.name,
          corners: outcome.corners,
          imageKey: `raster-${id.slice(3)}.png`,
          image: outcome.png,
          provenance: { sourceFile: file.name, droppedCount: 0 },
        });
        toast.success(`${file.name}: imported as a ${outcome.crs} image`);
        added(boxOfCorners(outcome.corners));
        return true;
      }

      let features = 0;
      let dropped = 0;
      let box: LngLatBox | null = null;
      for (const layer of outcome.layers) {
        box = union(box, computeFeatureCollectionBounds(layer.fc));
        addDataLayer({
          id: `dl:${crypto.randomUUID()}`,
          fc: layer.fc,
          label: layer.label,
          style: defaultLayerStyle(layer.fc),
          provenance: {
            sourceFile: file.name,
            droppedCount: layer.droppedCount,
          },
        });
        features += layer.fc.features.length;
        dropped += layer.droppedCount;
      }
      const asLayers =
        outcome.layers.length > 1 ? ` as ${outcome.layers.length} layers` : "";
      const converted = outcome.reprojectedFrom
        ? `, converted from ${outcome.reprojectedFrom} to longitude and latitude`
        : "";
      const imported = `${file.name}: ${features} ${
        features === 1 ? "place" : "places"
      } imported${asLayers}${converted}`;
      if (dropped > 0) {
        const record = format === "csv" ? "row" : "item";
        toast.warning(
          `${imported}. ${dropped} ${
            dropped === 1 ? record : `${record}s`
          } had no place on the map.`,
        );
      } else {
        toast.success(imported);
      }
      added(box);
      return true;
    },
    [addDataLayer, addRasterLayer, ask, attempt, isReadOnly, toast],
  );

  /** Import files one after another, so two large parses never overlap. */
  const runAll = useCallback(
    async (files: Array<{ file: File; format: ImportFormat }>) => {
      const left = new AbortController();
      const unwatch = onMapLeft?.(() => left.abort());
      const stopped: string[] = [];
      let anyAdded = false;
      let box: LngLatBox | null = null;
      const added = (one: LngLatBox | null) => {
        anyAdded = true;
        box = union(box, one);
      };
      try {
        for (const { file, format } of files) {
          if (
            left.signal.aborted ||
            isReadOnly?.() ||
            !(await runOne(file, format, left.signal, added))
          ) {
            stopped.push(file.name);
          }
        }
      } finally {
        unwatch?.();
      }
      // One fit for all the files: a fit per file would leave the camera on
      // the last one.
      if (anyAdded && !left.signal.aborted) {
        onImported?.(box);
      }
      if (stopped.length > 0) {
        toast.warning(
          `${
            stopped.length === 1
              ? `${stopped[0]} was`
              : `${stopped.length} files were`
          } not imported${
            isReadOnly?.()
              ? `. ${READ_ONLY_REASON}`
              : ": you opened another map"
          }`,
        );
      }
    },
    [isReadOnly, onImported, onMapLeft, runOne, toast],
  );

  const importFiles = useCallback(
    (files: File[]) => {
      const data = files.flatMap((file) => {
        const format = detectFormat(file);
        if (format) {
          return [{ file, format }];
        }
        const unbuilt = unbuiltFormatLabel(file.name);
        toast.error(
          unbuilt
            ? `${file.name}: ${unbuilt} import isn't supported yet — atlasdraw reads ${SUPPORTED_FORMATS}`
            : `${file.name}: unsupported file type — expected ${SUPPORTED_FORMATS}`,
        );
        return [];
      });
      void runAll(data);
    },
    [runAll, toast],
  );

  useEffect(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }

    const onDropCapture = (e: DragEvent) => {
      const files = Array.from(e.dataTransfer?.files ?? []);
      const data = files.flatMap((file) => {
        const format = detectFormat(file);
        return format ? [{ file, format }] : [];
      });
      if (data.length === 0) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const skipped = files.length - data.length;
      if (skipped > 0) {
        toast.warning(
          `${skipped} of the dropped files ${
            skipped === 1 ? "is" : "are"
          } not a data file and ${skipped === 1 ? "was" : "were"} not imported`,
        );
      }
      void runAll(data);
    };
    const onDragOverCapture = (e: DragEvent) => {
      e.preventDefault();
    };
    root.addEventListener("drop", onDropCapture, { capture: true });
    root.addEventListener("dragover", onDragOverCapture, { capture: true });
    return () => {
      root.removeEventListener("drop", onDropCapture, { capture: true });
      root.removeEventListener("dragover", onDragOverCapture, {
        capture: true,
      });
    };
  }, [runAll, rootRef, toast]);

  return { importFiles };
}
