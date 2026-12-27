// SPDX-License-Identifier: AGPL-3.0-only
//
// One rule for a "zoom to", a searched place and "Show where I am", in the
// editor and in a shared map: glide to a near view, jump to a far one.

import type * as maplibregl from "maplibre-gl";

/** At most this many zoom levels are flown; more is a wait of seconds. */
const SHORT_FLIGHT_LEVELS = 2;

/**
 * True when the view is near enough to fly to. A flight asks for the tiles of
 * every zoom on its way, those of the target last. "In view" is not enough:
 * the whole world has every place in view.
 */
export function isShortFlight(
  map: {
    getZoom(): number;
    getBounds(): { contains(at: maplibregl.LngLatLike): boolean };
  },
  to: { center: maplibregl.LngLatLike; zoom: number },
): boolean {
  return (
    map.getBounds().contains(to.center) &&
    Math.abs(to.zoom - map.getZoom()) <= SHORT_FLIGHT_LEVELS
  );
}
