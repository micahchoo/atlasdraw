// SPDX-License-Identifier: AGPL-3.0-only
// Read a shared map out of its link. The link holds the whole map:
//   - `v3:<base64url>`  the short form (@atlasdraw/data link.ts), which
//                       lib/shareLink.ts writes.
//   - `v2:<base64url>`  links from before 2026-12-26: the document's
//                       `.atlasdraw` bytes.
//   - `v1:<lz-string>`  older links: `JSON.stringify(doc)`. JSON has no Map,
//                       so these carry the manifest and the drawing only.
//                       They are still read, through the format migrations.
//
// Every form goes through the document gate (documentGate.ts#admit), so a
// viewer meets the same checks as a file the user opens.

import LZString from "lz-string";
import { base64UrlToUint8Array, unpackLink } from "@atlasdraw/data";

import { admit, type Admitted } from "./documentGate";

import type { SharedMap } from "../routes";

export type ShareLoadResult =
  | { kind: "ready"; admitted: Admitted }
  | { kind: "error"; message: string };

const DAMAGED = "This link is damaged or was cut short. Ask for it again.";
const NEWER = "A newer version of Atlasdraw made this link. Reload the page.";

/** The newest form that payloadOf reads. */
const NEWEST_FORM = 3;

/** What a link holds, for the gate; null when it cannot be read. */
async function payloadOf(link: SharedMap): Promise<unknown> {
  try {
    const body = link.slice("v3:".length);
    if (link.startsWith("v3:")) {
      return await unpackLink(base64UrlToUint8Array(body));
    }
    if (link.startsWith("v2:")) {
      return base64UrlToUint8Array(body);
    }
    const json = LZString.decompressFromBase64(body);
    return json ? JSON.parse(json) : null;
  } catch {
    return null;
  }
}

/** Resolve a shared map. A null map is a link the router could not read. */
export async function loadShareDocument(
  map: SharedMap | null,
): Promise<ShareLoadResult> {
  if (Number(map?.match(/^v(\d+):/)?.[1]) > NEWEST_FORM) {
    return { kind: "error", message: NEWER };
  }
  const payload = map === null ? null : await payloadOf(map);
  if (payload === null) {
    return { kind: "error", message: DAMAGED };
  }
  const result = await admit(payload, "share");
  if (result.ok) {
    return { kind: "ready", admitted: result };
  }
  return {
    kind: "error",
    message: result.notLoaded ? result.reason : `${DAMAGED} (${result.reason})`,
  };
}
