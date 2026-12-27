// SPDX-License-Identifier: AGPL-3.0-only
//
// Annotations: the layer panel's view of the drawing.
//
// An annotation is a scene element. There is no second list of them. The
// panel rows are computed from the scene (`annotationRows`), and the panel's
// commands write the element (`renameAnnotation`, `setAnnotationVisible`,
// `deleteAnnotation`, `moveAnnotation`). What the panel adds to an element is
// in `customData.atlas`:
//
//   label   — set only when the user renamed the element. A label that is
//             not set is generated when the row is shown, never stored.
//   hidden  — true while the user hides the element. The renderer in the
//             fork does not draw it and hit-testing does not find it
//             (packages/element/src/atlasHidden.ts).
//
// Because both are element content, Excalidraw's undo and redo carry
// them. Every command raises the element's version and
// records an undo step.

import { useMemo } from "react";

import { isTransparent } from "@atlasdraw/common";
import {
  CaptureUpdateAction,
  hasBackground,
  isPathALoop,
  newElementWith,
  syncMovedIndices,
} from "@atlasdraw/element";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";
import type { ExcalidrawElement } from "@atlasdraw/element/types";
import type { AppState, ElementOrToolType } from "@atlasdraw/excalidraw/types";
import type { LocalPoint } from "@atlasdraw/math";

import { freshNames } from "../lib/freshNames";

import {
  PIN_LIMITS,
  isPin,
  pinName,
  readPinDetails,
  withPinDetails,
} from "./pinDetails";
import { useSceneStore } from "./scene";

/** What the atlas stores on an element, under `customData.atlas`. */
export interface AtlasElementData {
  label?: string;
  hidden?: boolean;
  /**
   * Scene units per screen pixel at the zoom the element was drawn at. The
   * editor draws arrowheads, dashes and jitter in it
   * (packages/element/src/atlasStyleUnit.ts). Set at creation.
   */
  unit?: number;
}

/** The element fields the selector reads. */
export interface AnnotationSource {
  readonly id: string;
  readonly type?: string;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly points?: ReadonlyArray<readonly [number, number]>;
  readonly text?: string;
  /** A bound text before the editor broke its lines to fit the shape. */
  readonly originalText?: string;
  readonly strokeColor?: string;
  readonly backgroundColor?: string;
  readonly isDeleted?: boolean;
  readonly containerId?: string | null;
  readonly customData?: Record<string, unknown>;
}

/** One annotation row in the layer panel. */
export interface AnnotationRow {
  readonly kind: "annotation";
  readonly id: string;
  readonly label: string;
  /**
   * The label is the user's own words: a name they gave, a pin's title, or
   * the text the shape holds. False for a kind and a number ("Arrow 2").
   */
  readonly named: boolean;
  readonly visible: boolean;
  /** Position among the annotation rows, bottom of the z-order first. */
  readonly order: number;
  /** The colour a reader knows it by; null for an image. */
  readonly color: string | null;
}

/** The part of the Excalidraw API the commands use. */
export type SceneWriter = Pick<
  ExcalidrawImperativeAPI,
  "getAppState" | "getSceneElementsIncludingDeleted" | "updateScene"
>;

export function atlasData(el: AnnotationSource): AtlasElementData {
  const atlas = el.customData?.atlas;
  return atlas && typeof atlas === "object" ? (atlas as AtlasElementData) : {};
}

// ---------------------------------------------------------------------------
// Generated labels
// ---------------------------------------------------------------------------

/** The name of each Excalidraw element type in a generated label. */
const TOOL_NAMES: Record<string, string> = {
  rectangle: "Rectangle",
  ellipse: "Ellipse",
  diamond: "Diamond",
  freedraw: "Freehand line",
  arrow: "Arrow",
  line: "Line",
  text: "Text",
  image: "Image",
  frame: "Frame",
  embeddable: "Embed",
  iframe: "Embed",
  magicframe: "Frame",
  selection: "Selection",
};

const isPinSource = (el: AnnotationSource): boolean =>
  isPin({ type: el.type ?? "", customData: el.customData });

/** What a shape is, in one or two words. */
const kindOf = (el: AnnotationSource): string =>
  isPinSource(el)
    ? pinName(el.customData)
    : TOOL_NAMES[el.type ?? ""] ?? el.type ?? "Shape";

/** The longest name taken from a note, in characters. */
const NOTE_NAME_MAX = 40;

/** A text's own first words, on one line; "" for an empty one. */
function firstWords(el: AnnotationSource): string {
  const line = (el.originalText ?? el.text ?? "").trim().replace(/\s+/g, " ");
  if (line.length <= NOTE_NAME_MAX) {
    return line;
  }
  const space = line.lastIndexOf(" ", NOTE_NAME_MAX);
  return `${line.slice(0, space > 0 ? space : NOTE_NAME_MAX)}…`;
}

// ---------------------------------------------------------------------------
// The selector
// ---------------------------------------------------------------------------

/**
 * An element has a row of its own when it is live and is not text bound to a
 * container (that text is part of the container's row).
 */
const isRow = (el: AnnotationSource): boolean =>
  !el.isDeleted && !el.containerId;

/**
 * True when the fork paints the element's background. Every new element has
 * the current background colour, an arrow or a text too; a path is filled
 * only when it closes (packages/element shape.ts).
 */
function drawsFill({ type, points }: AnnotationSource): boolean {
  if (type === "line" || type === "freedraw") {
    return isPathALoop((points ?? []) as readonly LocalPoint[]);
  }
  return hasBackground(type as ElementOrToolType);
}

/** A filled shape's background, else its line. An image has neither. */
function colorOf(el: AnnotationSource): string | null {
  const opaque = (c?: string) => (c && !isTransparent(c) ? c : null);
  return el.type === "image"
    ? null
    : (drawsFill(el) ? opaque(el.backgroundColor) : null) ??
        opaque(el.strokeColor);
}

/**
 * The panel's annotation rows: one per live element, in scene order (the
 * bottom of the z-order first). Pure: the same elements give equal rows.
 *
 * A label is the user's own words when there are any. Else it is the kind of
 * shape, with a number from the second one on: "Rectangle", "Rectangle 2".
 */
export function annotationRows(
  elements: readonly AnnotationSource[],
): AnnotationRow[] {
  const held = new Map<string, string>();
  for (const el of elements) {
    if (el.containerId && !el.isDeleted) {
      held.set(el.containerId, firstWords(el));
    }
  }
  const words = (el: AnnotationSource): string | undefined => {
    // A pin's name is its title, not a second name in the panel only.
    const title = isPinSource(el)
      ? readPinDetails(el.customData).title
      : undefined;
    const { label } = atlasData(el);
    const own = el.type === "text" ? firstWords(el) : held.get(el.id);
    return title ?? (typeof label === "string" ? label : own || undefined);
  };

  const shown = elements.filter(isRow).map((el) => ({ el, name: words(el) }));
  const fresh = freshNames(shown.flatMap(({ name }) => name ?? []));
  return shown.map(({ el, name }, order) => ({
    kind: "annotation",
    id: el.id,
    label: name ?? fresh(kindOf(el)),
    named: name !== undefined,
    visible: atlasData(el).hidden !== true,
    order,
    color: colorOf(el),
  }));
}

/** The layer panel's annotation rows. */
export function useAnnotationRows(): AnnotationRow[] {
  const elements = useSceneStore((s) => s.elements);
  return useMemo(() => annotationRows(elements), [elements]);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

type Element = ExcalidrawElement;

type Selection = Pick<AppState, "selectedElementIds" | "selectedLinearElement">;

function commit(
  scene: SceneWriter,
  elements: readonly Element[],
  appState?: Selection,
): void {
  scene.updateScene({
    elements,
    appState,
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/** Write a new `customData` on one element. */
function writeCustomData(
  scene: SceneWriter,
  id: string,
  update: (el: Element) => Record<string, unknown>,
  appState?: Selection,
): void {
  let changed = false;
  const next = scene.getSceneElementsIncludingDeleted().map((el) => {
    if (el.id !== id) {
      return el;
    }
    changed = true;
    return newElementWith(el, { customData: update(el) });
  });
  if (changed) {
    commit(scene, next, appState);
  }
}

/**
 * Give an element the user's name. There is no "back to generated": a name
 * someone typed is a decision, and a name that reverts on its own is worse
 * than no rename. The name of a pin is its title, which the map shows.
 */
export function renameAnnotation(
  scene: SceneWriter,
  id: string,
  label: string,
): void {
  writeCustomData(scene, id, (el) =>
    isPin(el)
      ? withPinDetails(el.customData, {
          ...readPinDetails(el.customData),
          title: label.slice(0, PIN_LIMITS.title),
        })
      : { ...el.customData, atlas: { ...atlasData(el), label } },
  );
}

/** The selection without the element `id` and the text bound to it. */
function selectionWithout(scene: SceneWriter, id: string): Selection {
  const { selectedElementIds, selectedLinearElement } = scene.getAppState();
  const parts = new Set(annotationParts(scene, id));
  return {
    selectedElementIds: Object.fromEntries(
      Object.entries(selectedElementIds).filter(([key]) => !parts.has(key)),
    ),
    // The handles of a line or an arrow.
    selectedLinearElement:
      selectedLinearElement?.elementId === id ? null : selectedLinearElement,
  };
}

/**
 * Show or hide an element. A hidden one leaves the selection, or the next
 * Delete would take a shape that nobody sees. Undo brings both back.
 */
export function setAnnotationVisible(
  scene: SceneWriter,
  id: string,
  visible: boolean,
): void {
  writeCustomData(
    scene,
    id,
    (el) => {
      const { hidden: _hidden, ...rest } = atlasData(el);
      return {
        ...el.customData,
        atlas: visible ? rest : { ...rest, hidden: true },
      };
    },
    visible ? undefined : selectionWithout(scene, id),
  );
}

/** The element and the text bound to it, those not deleted: what a delete takes. */
export function annotationParts(scene: SceneWriter, id: string): string[] {
  return scene
    .getSceneElementsIncludingDeleted()
    .filter(
      (el) =>
        !el.isDeleted &&
        (el.id === id ||
          (el as { containerId?: string | null }).containerId === id),
    )
    .map((el) => el.id);
}

/** Write `isDeleted` on the elements `ids`; null when none changed. */
function withDeleted(
  scene: SceneWriter,
  ids: readonly string[],
  deleted: boolean,
): readonly Element[] | null {
  const want = new Set(ids);
  let changed = false;
  const next = scene.getSceneElementsIncludingDeleted().map((el) => {
    if (!want.has(el.id) || el.isDeleted === deleted) {
      return el;
    }
    changed = true;
    return newElementWith(el, { isDeleted: deleted });
  });
  return changed ? next : null;
}

/** Delete the element, and the text bound to it, as an undoable step. */
export function deleteAnnotation(scene: SceneWriter, id: string): void {
  const next = withDeleted(scene, annotationParts(scene, id), true);
  if (next) {
    commit(scene, next);
  }
}

/**
 * Delete (or bring back) the elements `ids` where the drawing's own history
 * does not see it: the caller records the step in the editor's history
 * (session/history.ts), as one with an edit that is not the drawing's.
 */
export function setDeletedOutsideDrawingHistory(
  scene: SceneWriter,
  ids: readonly string[],
  deleted: boolean,
): void {
  const next = withDeleted(scene, ids, deleted);
  if (next) {
    scene.updateScene({
      elements: next,
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }
}

/**
 * Move an element to row position `toOrder` among the annotation rows,
 * which is its z-order among them. Out-of-range values clamp.
 */
export function moveAnnotation(
  scene: SceneWriter,
  id: string,
  toOrder: number,
): void {
  const all = scene.getSceneElementsIncludingDeleted();
  const rows = all.filter(isRow);
  const from = rows.findIndex((r) => r.id === id);
  if (from === -1) {
    return;
  }
  const to = Math.max(0, Math.min(toOrder, rows.length - 1));
  if (to === from) {
    return;
  }
  const source = all.find((el) => el.id === id);
  if (!source) {
    return;
  }
  const moved = newElementWith(source, {}, true);
  const rest = all.filter((el) => el.id !== id);
  const targetId = rows[to].id;
  const targetAt = rest.findIndex((el) => el.id === targetId);
  // Down the stack: below the target. Up the stack: above it.
  const insertAt = to < from ? targetAt : targetAt + 1;
  const next = [...rest.slice(0, insertAt), moved, ...rest.slice(insertAt)];
  commit(scene, syncMovedIndices(next, new Map([[id, moved]])));
}
