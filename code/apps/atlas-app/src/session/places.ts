// SPDX-License-Identifier: AGPL-3.0-only
//
// Go to a place the user asked for and mark it: a search result, or where
// they are. The mark is view state, so it cannot reach a saved, shared or
// exported map; "Put a pin here" makes a pin of it, as the Pin tool does.

import { CaptureUpdateAction } from "@atlasdraw/element";
import { pinSeed } from "@atlasdraw/tools";

import { buildToolContext } from "../hooks/useAtlasdrawTool";
import { isShortFlight } from "../lib/shortFlight";
import { askWhereIAm, cameraFor } from "../lib/whereIAm";

import type { EditorSession } from "./EditorSession";
import type { MarkedPlace } from "./view";

export function showPlace({ view }: EditorSession, place: MarkedPlace): void {
  const { map, setMarkedPlace } = view.getState();
  if (!map) {
    return;
  }
  const camera = cameraFor(map, place);
  setMarkedPlace({ ...place, zoom: camera.zoom });
  if (isShortFlight(map, camera)) {
    map.flyTo(camera);
  } else {
    map.jumpTo(camera);
  }
}

/** A pin with the name of the marked place, there, selected. The mark goes. */
export function putPinAtMark({ view, store }: EditorSession): void {
  const { map, api, markedPlace: place, setMarkedPlace } = view.getState();
  if (!map || !api || !place) {
    return;
  }
  // A pin has its size at the zoom it is made at. In the middle of a
  // short flight to the place that zoom is one the user never chose.
  const zoom = map.isMoving() ? place.zoom : map.getZoom();
  const id = buildToolContext(
    map,
    api,
    undefined,
    () => store.getState().doc.snapshot().world,
  ).excalidraw.addElement(pinSeed(place, zoom, place.name));
  // Selected, the pin is announced, and Enter opens its details. The rest of
  // the old selection must go too: a line left in point-edit mode while the
  // pin is selected makes the editor finalize it again and again. But a line
  // that still gets its points needs this state for the next click.
  const { multiElement, selectedLinearElement } = api.getAppState();
  api.updateScene({
    appState: {
      selectedElementIds: { [id]: true },
      selectedLinearElement: multiElement ? selectedLinearElement : null,
      selectedGroupIds: {},
      editingGroupId: null,
    },
    captureUpdate: CaptureUpdateAction.NEVER,
  });
  setMarkedPlace(null);
}

export function showWhereIAm(session: EditorSession): void {
  const { view, notify } = session;
  if (view.getState().locating) {
    return;
  }
  view.setState({ locating: true });
  askWhereIAm({
    units: () => view.getState().units,
    found: (place) => {
      view.setState({ locating: false });
      showPlace(session, { ...place, name: "I am here" });
    },
    failed: (message) => {
      view.setState({ locating: false });
      notify.error(message);
    },
    ifUnknown: "Search for a street near you.",
  });
}
