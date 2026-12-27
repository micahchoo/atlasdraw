// SPDX-License-Identifier: AGPL-3.0-only
//
// The document's file form.
//
//   toFile(doc)            the `.atlasdraw` content of a Document and its scene
//   encode(doc)            those contents as bytes; the same document gives
//                          the same bytes
//   fromFile(admitted)     the Document state an admitted file describes
//   loadDocument(admitted, api) open a file: a new Document, its drawing
//                          handed to Excalidraw, its camera and basemap
//                          restored
//
// A file is read and checked by the document gate (documentGate.ts#admit);
// these take only what it admitted. The editor, the share view and the
// embed open files through loadDocument, so there is one way to apply a
// file.

import { ulid } from "ulid";

import { CaptureUpdateAction, syncInvalidIndices } from "@atlasdraw/element";
import {
  CURRENT_MANIFEST_VERSION,
  geometryKindOf,
  write,
} from "@atlasdraw/data";
import { documentFrame } from "@atlasdraw/geo";

import type {
  BinaryFileData,
  DataURL,
  ExcalidrawImperativeAPI,
  FileId,
} from "@atlasdraw/excalidraw";

import type { AtlasdrawDocument, Camera, Manifest } from "@atlasdraw/data";

import { placeDrawing, type PlaceableElement } from "../lib/placeDrawing";

import {
  DEFAULT_CAMERA,
  DEFAULT_DOCUMENT_TITLE,
  createDocument,
  currentDocument,
  openDocument,
  type Document,
  type DataLayerEntry,
  type DocumentInit,
  type OverlayEntry,
  type RasterLayerEntry,
  type TileLayerEntry,
} from "./document";

import { droppedMessage, type Admitted } from "./documentGate";
import { elementFileIds } from "./pinDetails";
import { sceneOf } from "./scene";
import { sceneSignature } from "./sceneSignature";

import type { FeatureCollection } from "geojson";
import type * as maplibregl from "maplibre-gl";

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------

/** The camera half of a MapLibre map: what a save reads. */
export interface CameraSource {
  getCenter(): { lng: number; lat: number };
  getZoom(): number;
  getBearing(): number;
  getPitch(): number;
}

/** The camera of `map`, or null when there is no map. */
export function liveCamera(map: CameraSource | null): Camera | null {
  if (!map) {
    return null;
  }
  const center = map.getCenter();
  return {
    center: [center.lng, center.lat],
    zoom: map.getZoom(),
    bearing: map.getBearing(),
    pitch: map.getPitch(),
  };
}

/**
 * A key that changes when the saved content changes: the document's revision
 * (layers, payloads, title, basemap) and the drawing's signature. The camera
 * is not in it: a pan is not an edit, so it must not move updatedAt.
 */
export function contentKey(doc: Document): string {
  return [doc.revision, sceneSignature(doc.scene.elements())].join("|");
}

type ManifestTileLayer = NonNullable<Manifest["tileLayers"]>[number];

function manifestTileLayer(entry: TileLayerEntry): ManifestTileLayer {
  return {
    kind: "tile",
    id: entry.id,
    label: entry.label,
    visible: entry.visible,
    opacity: entry.opacity,
    url: entry.url,
    ...(entry.attribution ? { attribution: entry.attribution } : {}),
  };
}

function manifestLayer(
  entry: DataLayerEntry | RasterLayerEntry,
): Manifest["layers"][number] {
  if (entry.kind === "raster") {
    return {
      kind: "raster",
      id: entry.id,
      label: entry.label,
      visible: entry.visible,
      corners: entry.corners,
      opacity: entry.opacity,
      imageKey: entry.imageKey,
      ...(entry.provenance ? { provenance: entry.provenance } : {}),
    };
  }
  return {
    kind: "data",
    id: entry.id,
    label: entry.label,
    visible: entry.visible,
    featureCount: entry.featureCount,
    geometryKind: entry.geometryKind,
    style: entry.style as Record<string, unknown>,
    source: `data/layer-${entry.id}.geojson`,
    ...(entry.provenance ? { provenance: entry.provenance } : {}),
  };
}

/**
 * The `.atlasdraw` content of a document. `now` is the save time; it becomes
 * updatedAt only when the content changed since the last save or load.
 *
 * The file bag holds each raster's PNG under its imageKey, and the scene
 * files that a live element uses. Excalidraw keeps every file it was ever
 * given; a pasted image whose element was deleted is not written.
 */
export function toFile(
  doc: Document,
  now: string = new Date().toISOString(),
  camera: Camera | null = null,
): AtlasdrawDocument {
  const state = doc.snapshot();
  const elements = doc.scene.elements();
  const updatedAt = doc.stamp(contentKey(doc), now);

  const layers = new Map<string, FeatureCollection>();
  const files = new Map<string, Blob>();
  for (const entry of state.overlays) {
    if (entry.kind === "data") {
      const fc = state.featureCollections[entry.id];
      if (fc) {
        layers.set(entry.id, fc);
      }
    } else if (entry.kind === "raster") {
      const image = state.images[entry.id];
      if (image) {
        files.set(entry.imageKey, image);
      }
    }
  }
  // A tile layer has no payload: the tiles stay on their server. The field
  // is written only when there is a tile layer, so a document without one
  // gives the same file as before tile layers existed.
  const tileLayers = state.overlays
    .filter((e): e is TileLayerEntry => e.kind === "tile")
    .sort((a, b) => a.order - b.order)
    .map(manifestTileLayer);

  // The files a live element uses: an image's, a pin's photo.
  const used = new Set(elements.flatMap(elementFileIds));
  for (const [id, file] of Object.entries(doc.scene.files())) {
    if (!used.has(id) || files.has(id)) {
      continue;
    }
    const blob =
      file &&
      typeof file.dataURL === "string" &&
      typeof file.mimeType === "string"
        ? decodedFile(file, file.dataURL, file.mimeType)
        : null;
    if (blob) {
      files.set(id, blob);
    }
  }

  return {
    manifest: {
      id: doc.id,
      version: CURRENT_MANIFEST_VERSION,
      title: state.title,
      createdAt: state.createdAt,
      updatedAt,
      basemap: { type: "registry", id: state.basemap },
      camera: camera ?? state.camera,
      world: state.world,
      layers: state.overlays
        .filter(
          (e): e is DataLayerEntry | RasterLayerEntry => e.kind !== "tile",
        )
        .map(manifestLayer),
      ...(tileLayers.length > 0 ? { tileLayers } : {}),
      permissions: { publicView: false },
    },
    scene: elements,
    layers,
    styleRef: {},
    files,
  };
}

/**
 * The document as `.atlasdraw` bytes. Every zip entry is stamped with
 * updatedAt, so the same content gives the same bytes.
 */
export function encode(
  doc: Document,
  camera: Camera | null = null,
): Promise<Blob> {
  return write(toFile(doc, undefined, camera));
}

// ---------------------------------------------------------------------------
// Saved to a file
// ---------------------------------------------------------------------------

/**
 * The content key each document had when it was last written to a file or
 * opened from one. The autosave keeps a copy in the browser; this is about
 * the user's own file.
 */
const fileKeys = new WeakMap<Document, string>();

/**
 * Record that the document is in a file: as it is now, or as it was when
 * `key` (its contentKey) was read, for a write that took time.
 */
export function markSavedToFile(
  doc: Document,
  key: string = contentKey(doc),
): void {
  fileKeys.set(doc, key);
}

/**
 * True when the document holds work that is not in a file: it is not blank,
 * and it changed since it was last written to or opened from a file. Open
 * asks before it replaces such a document.
 */
export function hasUnsavedWork(doc: Document): boolean {
  const blank =
    doc.scene.elements().length === 0 && doc.snapshot().overlays.length === 0;
  return !blank && fileKeys.get(doc) !== contentKey(doc);
}

// ---------------------------------------------------------------------------
// Open
// ---------------------------------------------------------------------------

/**
 * The Document state an admitted file describes. The gate left out every
 * layer that cannot draw, so each manifest entry here has its payload.
 */
export function fromFile({ doc: file }: Admitted): DocumentInit {
  const overlays: OverlayEntry[] = [];
  const featureCollections: Record<string, FeatureCollection> = {};
  const images: Record<string, Blob> = {};
  for (const entry of file.manifest.layers) {
    if (entry.kind === "raster") {
      const image = file.files.get(entry.imageKey);
      if (!image) {
        continue;
      }
      images[entry.id] = image;
      overlays.push({
        kind: "raster",
        id: entry.id,
        label: entry.label,
        visible: entry.visible,
        order: 0,
        corners: entry.corners,
        opacity: entry.opacity,
        imageKey: entry.imageKey,
        ...(entry.provenance ? { provenance: entry.provenance } : {}),
      });
      continue;
    }
    const fc = file.layers.get(entry.id);
    if (!fc) {
      continue;
    }
    featureCollections[entry.id] = fc;
    overlays.push({
      kind: "data",
      id: entry.id,
      label: entry.label,
      visible: entry.visible,
      order: 0,
      featureCount: fc.features.length,
      geometryKind: entry.geometryKind ?? geometryKindOf(fc),
      style: entry.style,
      ...(entry.provenance ? { provenance: entry.provenance } : {}),
    });
  }
  for (const entry of file.manifest.tileLayers ?? []) {
    overlays.push({
      kind: "tile",
      id: entry.id,
      label: entry.label,
      visible: entry.visible,
      order: 0,
      opacity: entry.opacity,
      url: entry.url,
      ...(entry.attribution ? { attribution: entry.attribution } : {}),
    });
  }
  return {
    id: file.manifest.id,
    createdAt: file.manifest.createdAt,
    updatedAt: file.manifest.updatedAt,
    title: file.manifest.title,
    basemap: file.manifest.basemap.id,
    camera: file.manifest.camera,
    world: file.manifest.world,
    overlays,
    featureCollections,
    images,
  };
}

/**
 * Move the map to a saved camera. Returns false when there is no map yet;
 * the caller that owns the editor's lifetime then applies it when the map
 * arrives (see usePersistenceWiring).
 */
export function restoreCamera(
  map: Pick<maplibregl.Map, "jumpTo"> | null,
  camera: Camera,
): boolean {
  if (!map) {
    return false;
  }
  map.jumpTo({
    center: camera.center,
    zoom: camera.zoom,
    bearing: camera.bearing,
    pitch: camera.pitch,
  });
  return true;
}

/** Rises with each loadDocument; only the latest one may open its file. */
let loadTicket = 0;

async function blobToDataURL(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () =>
      reject(reader.error ?? new Error("FileReader failed"));
    reader.readAsDataURL(blob);
  });
}

/**
 * Open a file in an editor. A new Document replaces the open one (its
 * layers, payloads and raster URLs go with it), the basemap and camera are
 * restored, and Excalidraw gets the drawing and its files.
 *
 * The drawing goes in as one update that undo does not record, and the undo
 * history is cleared: an undo after opening a file must not take the file
 * back, nor reach into the previous document. Raster PNGs are not given to
 * Excalidraw; they are the document's, not the drawing's.
 *
 * `onDropped` hears what the gate left out or repaired, in the user's
 * words, when it did either.
 *
 * The new Document settles on the loaded content, so a save with no edit
 * keeps the file's updatedAt. The result is null, and nothing changes, when
 * the open is overtaken while the files are read: `signal` was aborted, a
 * later loadDocument started, or another document was opened.
 */
export async function loadDocument(
  admitted: Admitted,
  api: Pick<
    ExcalidrawImperativeAPI,
    "addFiles" | "getFiles" | "getSceneElements" | "updateScene"
  > &
    // The viewer's drawing has no undo.
    Partial<Pick<ExcalidrawImperativeAPI, "history">>,
  options: {
    signal?: AbortSignal;
    /** The map to move to the file's camera, when there is one. */
    map?: Pick<maplibregl.Map, "jumpTo"> | null;
    /** Told what the gate left out or repaired, when it did. */
    onDropped?: (message: string) => void;
    /** The user did not leave the map they were in (`openDocument`). */
    sameMap?: boolean;
  } = {},
): Promise<Document | null> {
  const ticket = ++loadTicket;
  const before = currentDocument();
  const file = admitted.doc;
  // The document is bound to the Excalidraw it is opened into.
  const doc = createDocument(fromFile(admitted), sceneOf(api));
  const rasterKeys = new Set(
    file.manifest.layers.flatMap((l) =>
      l.kind === "raster" ? [l.imageKey] : [],
    ),
  );
  const sceneFiles: BinaryFileData[] = await Promise.all(
    Array.from(file.files.entries())
      .filter(([key]) => !rasterKeys.has(key))
      .map(async ([id, blob]) => ({
        id: id as FileId,
        mimeType: (blob.type ||
          "application/octet-stream") as BinaryFileData["mimeType"],
        dataURL: (await blobToDataURL(blob)) as DataURL,
        created: Date.now(),
        lastRetrieved: Date.now(),
      })),
  );

  // An editor that went away while the files were read must not be changed.
  if (
    options.signal?.aborted ||
    ticket !== loadTicket ||
    currentDocument() !== before
  ) {
    return null;
  }
  // From here the open is one synchronous step.
  openDocument(doc, { sameMap: options.sameMap });
  restoreCamera(options.map ?? null, file.manifest.camera);

  const dropped = droppedMessage(admitted);
  if (dropped) {
    console.warn("[atlasdraw] opened with parts left out", {
      ...admitted.dropped,
      missing: admitted.missing,
    });
    options.onDropped?.(dropped);
  }
  // syncInvalidIndices repairs missing fractional indices in older files; it
  // is a no-op when they are valid.
  api.updateScene({
    elements: syncInvalidIndices(
      file.scene as unknown as Parameters<typeof syncInvalidIndices>[0],
    ) as unknown as Parameters<typeof api.updateScene>[0]["elements"],
    captureUpdate: CaptureUpdateAction.NEVER,
  });
  api.history?.clear();
  if (sceneFiles.length > 0) {
    api.addFiles(sceneFiles);
  }

  doc.settle(contentKey(doc));
  return doc;
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

/**
 * A bare `.excalidraw` file as a new document: the drawing comes in at
 * `camera`, where the user is looking (see placeDrawing), with no map layers
 * and the open document's basemap. Import only: the
 * caller must not keep a writable handle to the source file, or a later save
 * would write zip bytes over it.
 *
 * Throws on malformed input; the caller reports it like any open failure.
 */
export function documentFromExcalidrawJson(
  text: string,
  camera: Camera | null = null,
): AtlasdrawDocument {
  const parsed: unknown = JSON.parse(text);
  const obj = parsed as {
    type?: unknown;
    elements?: unknown;
    files?: unknown;
  };
  if (obj?.type !== "excalidraw" || !Array.isArray(obj.elements)) {
    throw new Error("not a valid .excalidraw file (missing type/elements)");
  }
  return documentFromExcalidrawScene(
    { elements: obj.elements, files: obj.files },
    camera,
  );
}

/**
 * An Excalidraw scene (its elements and files) as a new document; see
 * documentFromExcalidrawJson. A dropped PNG or SVG that carries a scene
 * comes in here once the fork has read it.
 */
export function documentFromExcalidrawScene(
  scene: { elements: readonly unknown[]; files?: unknown },
  camera: Camera | null = null,
): AtlasdrawDocument {
  const files: Map<string, Blob> = new Map();
  if (scene.files && typeof scene.files === "object") {
    for (const [id, file] of Object.entries(
      scene.files as Record<string, { dataURL?: unknown; mimeType?: unknown }>,
    )) {
      if (
        !file ||
        typeof file.dataURL !== "string" ||
        typeof file.mimeType !== "string"
      ) {
        continue;
      }
      const blob = dataUrlToBlob(file.dataURL, file.mimeType);
      if (blob) {
        files.set(id, blob);
      }
    }
  }

  const now = new Date().toISOString();
  // The drawing opens where the user is looking, at the size it had.
  const at = camera ?? DEFAULT_CAMERA;
  const world = documentFrame(at.center[0], at.center[1]);
  return {
    manifest: {
      id: ulid(),
      version: CURRENT_MANIFEST_VERSION,
      // A .excalidraw file carries no title.
      title: DEFAULT_DOCUMENT_TITLE,
      createdAt: now,
      updatedAt: now,
      basemap: { type: "registry", id: currentDocument().snapshot().basemap },
      camera: at,
      world,
      layers: [],
      permissions: { publicView: false },
    },
    scene: placeDrawing(
      scene.elements as PlaceableElement[],
      world,
      at,
    ) as unknown as AtlasdrawDocument["scene"],
    layers: new Map(),
    styleRef: {},
    files,
  };
}

const decodedFiles = new WeakMap<
  object,
  { dataURL: string; mimeType: string; blob: Blob | null }
>();

/**
 * dataUrlToBlob for a file of the scene, decoded once: every autosave asks
 * for every image, and decoding large photos blocks the editor. The strings
 * are compared because Excalidraw rewrites an SVG's dataURL on the same
 * object (App.tsx, addMissingFiles).
 */
function decodedFile(
  file: object,
  dataURL: string,
  mimeType: string,
): Blob | null {
  const held = decodedFiles.get(file);
  if (held && held.dataURL === dataURL && held.mimeType === mimeType) {
    return held.blob;
  }
  const blob = dataUrlToBlob(dataURL, mimeType);
  decodedFiles.set(file, { dataURL, mimeType, blob });
  return blob;
}

/**
 * A `data:` URL as a Blob, or null for malformed input: one bad image must
 * not stop a save.
 */
function dataUrlToBlob(dataURL: string, mimeType: string): Blob | null {
  if (!dataURL.startsWith("data:")) {
    return null;
  }
  const commaIdx = dataURL.indexOf(",");
  if (commaIdx < 0) {
    return null;
  }
  const meta = dataURL.slice(5, commaIdx);
  const payload = dataURL.slice(commaIdx + 1);
  try {
    if (meta.includes(";base64")) {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Blob([bytes], { type: mimeType });
    }
    return new Blob([decodeURIComponent(payload)], { type: mimeType });
  } catch {
    return null;
  }
}
