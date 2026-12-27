// SPDX-License-Identifier: AGPL-3.0-only
//
// Pin details: a title, a description, a link and a photo on a pin.
//
// A pin is an ellipse the pin tool made (`customData.tool = "pin"`,
// tools/seedToElement.ts). Its details live on the element, in
// `customData.pin`, so they travel with the drawing on every path (file,
// share link) and an edit is one step of the drawing's own history.
// The photo is a file of the drawing, named by its id, like an image
// element's `fileId`.
//
// Every reader goes through `readPinDetails`, and the gate repairs a pin
// from outside with it (recordChecks.ts#checkElement). Text is shown as
// text nodes only. A link is kept only when it is http or https
// (`safeLink`), and the page shows it with rel="noopener noreferrer".
//
// The editor writes details with `setPinDetails`: one step of the drawing's
// own history, so Ctrl+Z takes it back like a move or a recolor.
//
// No DOM: the gate's node tests load it.

import {
  CaptureUpdateAction,
  PIN_REACH_PX,
  isAtlasHidden,
  isPin,
  newElementWith,
} from "@atlasdraw/element";
import { sceneUnitsPerPixel, toScene, type WorldFrame } from "@atlasdraw/geo";

import type {
  BinaryFileData,
  ExcalidrawImperativeAPI,
} from "@atlasdraw/excalidraw/types";

import type { ExcalidrawElement } from "@atlasdraw/element/types";

/** Characters each field may hold. A longer field is dropped, not cut. */
export const PIN_LIMITS = {
  title: 200,
  description: 100_000,
  link: 2_048,
  /** A file id, as recordChecks.ts caps it. */
  photo: 256,
} as const;

export interface PinDetails {
  title?: string;
  description?: string;
  /** An http or https address. */
  link?: string;
  /** The id of a file of the drawing. */
  photo?: string;
}

export { isPin };

/** How far from a pin's dot or title a click still opens it, in px. */
const PIN_CLICK_REACH_PX = 6;
/** The same for a finger: the dot is then a target 46 px wide. */
export const PIN_FINGER_REACH_PX = 15;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The address when it is http or https and within the cap; else null. */
export function safeLink(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === "" || trimmed.length > PIN_LIMITS.link) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  return url.protocol === "https:" || url.protocol === "http:"
    ? url.href
    : null;
}

function text(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.trim() !== "" && value.length <= max
    ? value
    : undefined;
}

/** The valid details of an element's customData; a wrong field is left out. */
export function readPinDetails(customData: unknown): PinDetails {
  const pin = isRecord(customData) ? customData.pin : undefined;
  if (!isRecord(pin)) {
    return {};
  }
  const link =
    typeof pin.link === "string" && safeLink(pin.link) === pin.link
      ? pin.link
      : undefined;
  const details: PinDetails = {
    title: text(pin.title, PIN_LIMITS.title),
    description: text(pin.description, PIN_LIMITS.description),
    link,
    photo: text(pin.photo, PIN_LIMITS.photo),
  };
  return Object.fromEntries(
    Object.entries(details).filter(([, v]) => v !== undefined),
  ) as PinDetails;
}

/**
 * customData with `pin` set to the valid fields of `details`; without `pin`
 * when none is set. The other keys stay.
 */
export function withPinDetails(
  customData: Record<string, unknown> | undefined,
  details: PinDetails,
): Record<string, unknown> {
  const { pin: _old, ...rest } = customData ?? {};
  const clean = readPinDetails({ pin: details });
  return Object.keys(clean).length > 0 ? { ...rest, pin: clean } : rest;
}

/**
 * The fields of an element these functions read. A saved scene element
 * (`@atlasdraw/data` SceneElement) has them as `unknown`.
 */
interface ElementLike {
  readonly type: string;
  readonly isDeleted?: unknown;
  readonly customData?: unknown;
  readonly fileId?: unknown;
}

/**
 * The files an element needs: an image's file, a pin's photo. Each path
 * that keeps, saves or sends the drawing's files asks this, so a photo is
 * never dropped as unused.
 */
export function elementFileIds(el: ElementLike): string[] {
  if (el.isDeleted === true) {
    return [];
  }
  const ids: string[] = [];
  if (typeof el.fileId === "string" && el.fileId !== "") {
    ids.push(el.fileId);
  }
  if (isPin(el)) {
    const photo = readPinDetails(el.customData).photo;
    if (photo) {
      ids.push(photo);
    }
  }
  return ids;
}

/** The name of a pin wherever the app names it. */
export function pinName(customData: unknown): string {
  return readPinDetails(customData).title ?? "Pin";
}

/**
 * The pin at a place on the map, or null: the one whose edge is nearest, and
 * of two as near the topmost. The reach past its dot is screen pixels at the
 * map's zoom.
 */
export function pinAt(
  elements: readonly ExcalidrawElement[],
  frame: WorldFrame,
  lngLat: { lng: number; lat: number },
  zoom: number,
  reachPx = PIN_CLICK_REACH_PX,
): ExcalidrawElement | null {
  const p = toScene(frame, lngLat.lng, lngLat.lat);
  const px = sceneUnitsPerPixel(frame, zoom);
  let nearest: ExcalidrawElement | null = null;
  let best = reachPx * px;
  for (const el of elements) {
    if (el.isDeleted || !isPin(el) || isAtlasHidden(el)) {
      continue;
    }
    const dx = p.x - (el.x + el.width / 2);
    const dy = p.y - (el.y + el.height / 2);
    const past = Math.max(0, Math.hypot(dx, dy) - PIN_REACH_PX * px);
    if (past <= best) {
      best = past;
      nearest = el;
    }
  }
  return nearest;
}

/** The parts of a map `pinAtPoint` asks. */
export interface PinMap {
  unproject(point: [number, number]): { lng: number; lat: number };
  getZoom(): number;
  getLayer(id: string): unknown;
  queryRenderedFeatures(
    box: [[number, number], [number, number]],
    options: { layers: string[] },
  ): Array<{ properties?: Record<string, unknown> | null }>;
}

/** The map layers of the pins' titles and of the notes (lib/pinPlaces.ts). */
export const PIN_TITLES_ID = "atlasdraw:pins:title";
export const PIN_NOTES_ID = "atlasdraw:pins:note";

/**
 * The element whose words the map drew at a point, in one of its two layers.
 * Only the map knows where it put them.
 */
function wordsAt(
  layer: string,
  map: PinMap,
  elements: readonly ExcalidrawElement[],
  { x, y }: { x: number; y: number },
  reachPx: number,
): ExcalidrawElement | null {
  if (!map.getLayer(layer)) {
    return null;
  }
  const [words] = map.queryRenderedFeatures(
    [
      [x - reachPx, y - reachPx],
      [x + reachPx, y + reachPx],
    ],
    { layers: [layer] },
  );
  const id = words?.properties?.id;
  return elements.find((el) => el.id === id && !el.isDeleted) ?? null;
}

/** The small note whose label is at a point of the map. */
export const noteAtPoint = (
  map: PinMap,
  elements: readonly ExcalidrawElement[],
  point: { x: number; y: number },
) => wordsAt(PIN_NOTES_ID, map, elements, point, 0);

/**
 * The pin a click at a point of the map opens: the pin under it, else the
 * pin whose title is there.
 */
export function pinAtPoint(
  map: PinMap,
  elements: readonly ExcalidrawElement[],
  frame: WorldFrame,
  { x, y }: { x: number; y: number },
  reachPx = PIN_CLICK_REACH_PX,
): ExcalidrawElement | null {
  return (
    pinAt(elements, frame, map.unproject([x, y]), map.getZoom(), reachPx) ??
    wordsAt(PIN_TITLES_ID, map, elements, { x, y }, reachPx)
  );
}

/**
 * The data URL of a pin's photo, from the drawing's files; null when there
 * is none or the file is not an image. Never a URL of another host.
 */
export function photoUrlOf(
  details: PinDetails,
  files: Readonly<Record<string, { dataURL?: unknown } | undefined>>,
): string | null {
  const url = details.photo ? files[details.photo]?.dataURL : undefined;
  return typeof url === "string" && url.startsWith("data:image/") ? url : null;
}

/** The selected element when it is one pin; null otherwise. */
export function selectedPin(
  api: Pick<ExcalidrawImperativeAPI, "getAppState" | "getSceneElements">,
): ExcalidrawElement | null {
  const selected = api.getAppState().selectedElementIds;
  const ids = Object.keys(selected).filter((id) => selected[id]);
  if (ids.length !== 1) {
    return null;
  }
  const el = api.getSceneElements().find((e) => e.id === ids[0]);
  return el && isPin(el) ? el : null;
}

/** A photo the user picked, before it is a file of the drawing. */
export interface PinPhoto {
  /** The id of the file it becomes: written twice, it is still one file. */
  id: string;
  mimeType: string;
  dataURL: string;
}

/**
 * Write `details` onto the pin `pinId`, as one step of the drawing's
 * history. A new `photo` is added as a file of the drawing and named on the
 * pin. Nothing happens when `pinId` is no live pin, or when nothing changed.
 */
export function setPinDetails(
  api: Pick<
    ExcalidrawImperativeAPI,
    "getSceneElementsIncludingDeleted" | "updateScene" | "addFiles"
  >,
  pinId: string,
  details: PinDetails,
  photo?: PinPhoto,
): void {
  const all = api.getSceneElementsIncludingDeleted();
  const target = all.find((e) => e.id === pinId);
  if (!target || target.isDeleted || !isPin(target)) {
    return;
  }
  let next = details;
  if (photo) {
    api.addFiles([
      {
        id: photo.id,
        mimeType: photo.mimeType,
        dataURL: photo.dataURL,
        created: Date.now(),
      } as unknown as BinaryFileData,
    ]);
    next = { ...details, photo: photo.id };
  }
  const customData = withPinDetails(target.customData, next);
  // Saved with nothing changed (a bare pin the user did not name): a step
  // here would make the next undo look like it does nothing.
  if (
    JSON.stringify(readPinDetails(customData)) ===
    JSON.stringify(readPinDetails(target.customData))
  ) {
    return;
  }
  api.updateScene({
    elements: all.map((e) =>
      e.id === pinId ? newElementWith(e, { customData }) : e,
    ),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/**
 * A dropped pin is no step of the history until its dialog is answered
 * (useAtlasdrawTool.ts#buildToolContext). `keepPin` makes it one.
 */
export function keepPin(
  api: Pick<
    ExcalidrawImperativeAPI,
    "getSceneElementsIncludingDeleted" | "updateScene"
  >,
  pinId: string,
): void {
  api.updateScene({
    elements: api
      .getSceneElementsIncludingDeleted()
      // The store records only what differs from the scene: a new version.
      .map((e) => (e.id === pinId ? newElementWith(e, {}, true) : e)),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/** Take a dropped pin off the map, as if it was never dropped. */
export function discardPin(
  api: Pick<
    ExcalidrawImperativeAPI,
    "getSceneElementsIncludingDeleted" | "updateScene"
  >,
  pinId: string,
): void {
  api.updateScene({
    elements: api
      .getSceneElementsIncludingDeleted()
      .filter((e) => e.id !== pinId),
    captureUpdate: CaptureUpdateAction.EVENTUALLY,
  });
}

/**
 * Take a pin that `keepPin` made a step off the map, as a step of its own:
 * the map with the pin may be saved already, so this must be saved too.
 */
export function removeKeptPin(
  api: Pick<
    ExcalidrawImperativeAPI,
    "getSceneElementsIncludingDeleted" | "updateScene"
  >,
  pinId: string,
): void {
  api.updateScene({
    elements: api
      .getSceneElementsIncludingDeleted()
      .map((e) =>
        e.id === pinId ? newElementWith(e, { isDeleted: true }) : e,
      ),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}
