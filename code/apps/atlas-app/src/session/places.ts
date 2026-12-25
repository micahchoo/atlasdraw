// SPDX-License-Identifier: AGPL-3.0-only
//
// Go to a place the user asked for and mark it: a search result, or where
// they are. The mark is view state, so it cannot reach a saved, shared or
// exported map; "Put a pin here" makes a pin of it, as the Pin tool does.
//
// The browser's position is asked for only here, on a press. The viewer and
// the embed do not import this module, so they never ask. The position stays
// in the page, but the map then loads the tiles around it.

import { formatLength, pinSeed } from "@atlasdraw/tools";

import { buildToolContext } from "../hooks/useAtlasdrawTool";

import type { UnitSystem } from "@atlasdraw/tools";

import type { EditorSession } from "./EditorSession";
import type { MarkedPlace } from "./view";

export function showPlace(
  { view }: EditorSession,
  { name, lng, lat, zoom, note }: MarkedPlace,
): void {
  const { map, setMarkedPlace } = view.getState();
  if (!map) {
    return;
  }
  // The user who is already close must not lose the streets around it.
  const inView = map.getBounds().contains([lng, lat]);
  const to = inView ? Math.max(map.getZoom(), zoom) : zoom;
  setMarkedPlace({ name, lng, lat, zoom: to, note });
  map.flyTo({ center: [lng, lat], zoom: to });
}

/** A pin with the name of the marked place, there. The mark goes. */
export function putPinAtMark({ view, store }: EditorSession): void {
  const { map, api, markedPlace: place, setMarkedPlace } = view.getState();
  if (!map || !api || !place) {
    return;
  }
  // A pin has its size at the zoom it is made at. In the middle of the
  // flight to the place that zoom is one the user never chose.
  const zoom = map.isMoving() ? place.zoom : map.getZoom();
  buildToolContext(
    map,
    api,
    undefined,
    () => store.getState().doc.snapshot().world,
  ).excalidraw.addElement(pinSeed(place, zoom, place.name));
  setMarkedPlace(null);
}

/** The streets around a person, with their names. */
const CLOSEST_ZOOM = 16;
/** A position less exact than this is told to the user. */
const ROUGH_M = 200;
const LOOK_FOR_MS = 15_000;

/** The zoom at which a circle of this radius is about 300 pixels wide. */
function zoomForRadius(meters: number, lat: number): number {
  const metersPerPixelAt0 = 78_271.5 * Math.cos((lat * Math.PI) / 180);
  const zoom = Math.log2((metersPerPixelAt0 * 150) / Math.max(meters, 1));
  return Math.min(CLOSEST_ZOOM, Math.max(0, zoom));
}

/** One digit: "4 km", never "4.21 km". */
function roughLength(meters: number, units: UnitSystem): string {
  const large = units === "metric" ? 1000 : 1609.344;
  return formatLength(Number((meters / large).toPrecision(1)) * large, units);
}

export function showWhereIAm(session: EditorSession): void {
  const { view, notify } = session;
  if (view.getState().locating) {
    return;
  }
  const unknown = () =>
    notify.error(
      "Your browser cannot tell where you are. Search for a street near you.",
    );
  if (!navigator.geolocation) {
    unknown();
    return;
  }
  view.setState({ locating: true });
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      view.setState({ locating: false });
      const { longitude: lng, latitude: lat, accuracy } = coords;
      showPlace(session, {
        name: "I am here",
        lng,
        lat,
        zoom: zoomForRadius(accuracy, lat),
        note:
          accuracy > ROUGH_M
            ? `Within about ${roughLength(
                accuracy,
                view.getState().units,
              )} of here`
            : undefined,
      });
    },
    ({ code }) => {
      view.setState({ locating: false });
      if (code === 1) {
        notify.error(
          "Your browser blocks your position. Allow it for this site in the browser's settings, then try again.",
        );
      } else {
        unknown();
      }
    },
    { enableHighAccuracy: true, timeout: LOOK_FOR_MS, maximumAge: 60_000 },
  );
}
