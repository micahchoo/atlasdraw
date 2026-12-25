// SPDX-License-Identifier: AGPL-3.0-only
//
// pressMap — a press that landed on the drawing becomes a drag of the map.
//
// The drawing lies over the map, so MapLibre does not see a press on it. This
// gives MapLibre the press as mouse events on its own element, and its own
// drag handler does the rest: the same click tolerance, speed and inertia as
// a drag with the hand tool, which reaches the map directly.
//
// A finger is sent as a mouse too. MapLibre reads touches by their target,
// and the target of this touch is the drawing.

import type * as maplibregl from "maplibre-gl";

export function pressMap(
  map: Pick<maplibregl.Map, "getCanvasContainer">,
  press: PointerEvent,
): void {
  const container = map.getCanvasContainer();
  const send = (target: EventTarget, type: string, at: PointerEvent) =>
    target.dispatchEvent(
      new MouseEvent(type, {
        cancelable: true,
        clientX: at.clientX,
        clientY: at.clientY,
        button: 0,
        buttons: type === "mouseup" ? 0 : 1,
      }),
    );

  const move = (e: PointerEvent) => {
    // MapLibre follows a drag on the document. The browser sends a real
    // mouse's moves there itself.
    if (e.pointerId === press.pointerId && e.pointerType !== "mouse") {
      send(document, "mousemove", e);
    }
  };
  // Any other pointer going down ends the drag too: two fingers are a pinch,
  // which the drawing handles.
  const end = (e: PointerEvent) => {
    if (e.type !== "pointerdown" && e.pointerId !== press.pointerId) {
      return;
    }
    listeners.abort();
    send(container, "mouseup", e);
  };

  send(container, "mousedown", press);
  const listeners = new AbortController();
  const options = { signal: listeners.signal, capture: true };
  window.addEventListener("pointermove", move, options);
  window.addEventListener("pointerup", end, options);
  window.addEventListener("pointercancel", end, options);
  window.addEventListener("pointerdown", end, options);
}
