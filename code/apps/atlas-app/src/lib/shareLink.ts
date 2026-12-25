// SPDX-License-Identifier: AGPL-3.0-only
//
// Make a link that holds the whole map: `<base>m#v3:<base64url>`, the short
// form of the document (@atlasdraw/data link.ts), data layers and images
// included. The part after `#` stays in the browser, so no server ever sees
// the map.
//
// Nothing a person sees is left out to make a map fit. A map over MAX_BYTES
// gets no link: the dialog offers the file instead.

import { packLink, uint8ArrayToBase64Url } from "@atlasdraw/data";

import type { AtlasdrawDocument } from "@atlasdraw/data";

import { routeUrl } from "../routes";

/**
 * The most compressed bytes a link carries: 700 KiB is 955,734 characters.
 * Measured 2026-12-24: Firefox opens a link of 1 million characters and
 * fails at 1.9 million; Chromium opens both.
 */
export const MAX_BYTES = 700 * 1024;

/**
 * Above this many characters a chat or a mail program may cut the link. No
 * standard sets the number; 8,000 is what RFC 9110 asks every program to
 * take.
 */
export const LONG_LINK_CHARS = 8_000;

export interface ShareLink {
  url: string;
  /** True when a chat or a mail program may cut the link. */
  long: boolean;
}

/** The link to `doc`, or null when the map is too big for one. */
export async function makeShareLink(
  doc: AtlasdrawDocument,
): Promise<ShareLink | null> {
  const bytes = await packLink(doc);
  if (!bytes || bytes.byteLength > MAX_BYTES) {
    return null;
  }
  const url = routeUrl({
    kind: "share",
    map: `v3:${uint8ArrayToBase64Url(bytes)}`,
  });
  return { url, long: url.length > LONG_LINK_CHARS };
}
