// SPDX-License-Identifier: AGPL-3.0-only
// Read a shared map out of its link. The link holds the whole map:
//   - `v2:<base64url>`  the document's `.atlasdraw` bytes (lib/shareLink.ts).
//   - `v1:<lz-string>`  older links: `JSON.stringify(doc)`. JSON has no Map,
//                       so these carry the manifest and the drawing only.
//                       They are still read, through the format migrations.
//
// Both shapes go through the document gate (documentGate.ts#admit), so a
// viewer meets the same checks as a file the user opens.

import LZString from "lz-string";
import { base64UrlToUint8Array } from "@atlasdraw/data";

import { admit, type Admitted } from "./documentGate";

import type { SharedMap } from "../routes";

export type ShareLoadResult =
  | { kind: "ready"; admitted: Admitted }
  | { kind: "error"; message: string };

const DAMAGED = "This link is damaged or was cut short. Ask for it again.";

/** The bytes or the JSON a link holds; null when they cannot be read. */
function payloadOf(link: SharedMap): unknown {
  try {
    const body = link.slice("v2:".length);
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
  const payload = map === null ? null : payloadOf(map);
  if (payload === null) {
    return { kind: "error", message: DAMAGED };
  }
  const result = await admit(payload, "share");
  return result.ok
    ? { kind: "ready", admitted: result }
    : { kind: "error", message: `${DAMAGED} (${result.reason})` };
}
