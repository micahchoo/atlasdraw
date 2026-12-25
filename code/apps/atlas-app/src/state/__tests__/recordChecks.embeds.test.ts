// @vitest-environment node
// SPDX-License-Identifier: AGPL-3.0-only
//
// A map from a stranger cannot hold a live web page: `iframe` and
// `embeddable` elements fail the element check.

import { describe, expect, it } from "vitest";

import { checkElement } from "../recordChecks";

const record = (type: string) => ({
  id: "x",
  type,
  x: 0,
  y: 0,
  width: 300,
  height: 200,
  version: 1,
  versionNonce: 1,
  isDeleted: false,
  link: "https://www.youtube.com/watch?v=gkGMXY0wekg",
  customData: {
    generationData: { status: "done", html: "<script>1</script>" },
  },
});

describe("element check", () => {
  it("refuses iframe and embeddable elements and keeps a rectangle", () => {
    expect(checkElement(record("iframe"))).toBeNull();
    expect(checkElement(record("embeddable"))).toBeNull();
    expect(checkElement(record("rectangle"))).not.toBeNull();
  });
});
