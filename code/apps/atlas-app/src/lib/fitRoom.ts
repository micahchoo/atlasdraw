// SPDX-License-Identifier: AGPL-3.0-only
//
// The room that a fit keeps free around the content, and how close it goes.
// fitMapToContent.ts fits the map with it, and the page's inline script
// guesses that fit (firstView.ts), so keep every import small.

import { isPhoneScreen } from "./phoneScreen";

/** Padding (px) around the framed content, and at the bottom of a phone. */
export const FIT_PADDING = 64;
/** A phone is narrow: at the big margin the content is a third of its map. */
const PHONE_FIT_PADDING = 20;
/** The closest zoom that a fit may pick. */
export const FIT_MAX_ZOOM = 16;

export interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** The padding at each side and at the top. */
export const sidePadding = (): number =>
  isPhoneScreen() ? PHONE_FIT_PADDING : FIT_PADDING;

export function fitPadding(roomRight = 0): number | Padding {
  const side = sidePadding();
  return side === FIT_PADDING && roomRight === 0
    ? FIT_PADDING
    : {
        top: side,
        right: side + roomRight,
        // The editor's toolbar is over the bottom of a phone's map. The
        // shared view keeps the same room, so both open on one view.
        bottom: FIT_PADDING,
        left: side,
      };
}
