// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { savedDocument } from "../state/__tests__/fixtures/documentWorld";

import { makeShareLink } from "./shareLink";

/** A document with `bytes` of image data that does not compress. */
function docOf(bytes: number) {
  const noise = new Uint8Array(bytes);
  let x = 1;
  for (let i = 0; i < bytes; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    noise[i] = x >>> 24;
  }
  return savedDocument({
    files: new Map([["img-1", new Blob([noise], { type: "image/png" })]]),
  } as never);
}

describe("makeShareLink", () => {
  it("puts the whole map in the link, after the #", async () => {
    const link = await makeShareLink(docOf(0));

    expect(link?.url).toMatch(/\/m#v3:[\w-]+$/);
    expect(link?.long).toBe(false);
  });

  it("marks a link that a chat or mail program may cut", async () => {
    const link = await makeShareLink(docOf(20_000));

    expect(link?.long).toBe(true);
  });

  it("makes no link for a map that is too big for the browser's address", async () => {
    expect(await makeShareLink(docOf(600 * 1024))).not.toBeNull();
    expect(await makeShareLink(docOf(800 * 1024))).toBeNull();
  });
});
