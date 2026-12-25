// SPDX-License-Identifier: AGPL-3.0-only
//
// Where the person at the screen is, from the browser. The editor and the
// page of a shared map ask, only on a press; an embed never does. The
// position stays in the page, but the map then loads the tiles around it.

import { formatLength } from "@atlasdraw/tools";

import type { UnitSystem } from "@atlasdraw/tools";
import type * as maplibregl from "maplibre-gl";

import type { MarkedPlace } from "../session/view";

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

/** Ask the browser. One of `found` and `failed` is called. */
export function askWhereIAm({
  units,
  found,
  failed,
  ifUnknown,
}: {
  /** Read when the answer comes. */
  units: () => UnitSystem;
  found: (place: Omit<MarkedPlace, "name">) => void;
  /** Gets what happened and what the user can do. */
  failed: (message: string) => void;
  /** What the user can do when the browser does not know. */
  ifUnknown: string;
}): void {
  const unknown = () =>
    failed(`Your browser cannot tell where you are. ${ifUnknown}`);
  if (!navigator.geolocation) {
    unknown();
    return;
  }
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      const { longitude: lng, latitude: lat, accuracy } = coords;
      found({
        lng,
        lat,
        zoom: zoomForRadius(accuracy, lat),
        note:
          accuracy > ROUGH_M
            ? `Within about ${roughLength(accuracy, units())} of here`
            : undefined,
      });
    },
    ({ code }) =>
      code === 1
        ? failed(
            "Your browser blocks your position. Allow it for this site in the browser's settings, then try again.",
          )
        : unknown(),
    { enableHighAccuracy: true, timeout: LOOK_FOR_MS, maximumAge: 60_000 },
  );
}

/** The camera that shows a place, never farther out than the user is now. */
export function cameraFor(
  map: Pick<maplibregl.Map, "getBounds" | "getZoom">,
  { lng, lat, zoom }: Omit<MarkedPlace, "name">,
): { center: [number, number]; zoom: number } {
  // The user who is already close must not lose the streets around it.
  const inView = map.getBounds().contains([lng, lat]);
  return {
    center: [lng, lat],
    zoom: inView ? Math.max(map.getZoom(), zoom) : zoom,
  };
}
