// SPDX-License-Identifier: AGPL-3.0-only
//
// Maps saved before 2026-12-25 hold a pin as a drawn circle, some of them
// hundreds of metres wide after a zoom, and an arrow that stops outside it.
// A pin is a point now (element/src/atlasPin.ts), so the gate opens each old
// pin as one, in the place of its middle, with its arrows' ends on it.

import { PIN_SIZE, isPin } from "@atlasdraw/element";

import type { SceneElement } from "@atlasdraw/data";
import type { ExcalidrawArrowElement } from "@atlasdraw/element/types";

type At = { x: number; y: number };

/** The arrow with its bound ends moved to the pins they point at. */
function onPins(
  arrow: ExcalidrawArrowElement,
  pins: ReadonlyMap<string, At>,
): ExcalidrawArrowElement {
  const from = pins.get(arrow.startBinding?.elementId ?? "");
  const to = pins.get(arrow.endBinding?.elementId ?? "");
  // A right-angled arrow has its corners to keep; the next move of the pin
  // brings its end there.
  if ((!from && !to) || arrow.elbowed || arrow.points.length < 2) {
    return arrow;
  }
  const at = arrow.points.map(([x, y]) => ({
    x: arrow.x + x,
    y: arrow.y + y,
  }));
  at[0] = from ?? at[0];
  at[at.length - 1] = to ?? at[at.length - 1];
  const xs = at.map((p) => p.x);
  const ys = at.map((p) => p.y);
  return {
    ...arrow,
    x: xs[0],
    y: ys[0],
    points: at.map((p) => [p.x - xs[0], p.y - ys[0]]),
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  } as unknown as ExcalidrawArrowElement;
}

export function pinsAsPoints(scene: readonly SceneElement[]): SceneElement[] {
  const pins = new Map<string, At>();
  for (const el of scene) {
    if (isPin(el)) {
      pins.set(el.id, {
        x: Number(el.x) + Number(el.width) / 2,
        y: Number(el.y) + Number(el.height) / 2,
      });
    }
  }
  return scene.map((el) => {
    const at = pins.get(el.id);
    if (at) {
      return {
        ...el,
        x: at.x - PIN_SIZE / 2,
        y: at.y - PIN_SIZE / 2,
        width: PIN_SIZE,
        height: PIN_SIZE,
      };
    }
    return el.type === "arrow"
      ? (onPins(
          el as unknown as ExcalidrawArrowElement,
          pins,
        ) as unknown as SceneElement)
      : el;
  });
}
