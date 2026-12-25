// @vitest-environment node
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";

import { checkOverlay } from "../recordChecks";

describe("a data layer's style from a file", () => {
  const entry = (style: object) => ({
    kind: "data",
    id: "dl:roads",
    label: "Roads",
    visible: true,
    order: 0,
    featureCount: 1,
    geometryKind: "line",
    style,
  });

  it("passes when the map can draw it", () => {
    const ok = entry({ strokeColor: "#333", strokeWidth: 2 });
    expect(checkOverlay(ok)).toBe(ok);
  });

  it("is skipped when the map cannot draw it, or it throws while it compiles", () => {
    expect(checkOverlay(entry({ strokeWidth: -5 }))).toBeNull();
    expect(
      checkOverlay(
        entry({ filter: { property: "n", op: "contains", value: 5 } }),
      ),
    ).toBeNull();
  });
});
