// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from "vitest";

import { tileAt } from "../early-tile";

describe("tileAt", () => {
  it("names a tile that exists for a middle past the date line", () => {
    const at = (x: number) => tileAt("{z}/{x}/{y}", 8, [x, 0.55]);

    expect(at(0.9999)).toBe("8/255/140");
    expect(at(1.001)).toBe("8/0/140");
    expect(at(-0.001)).toBe("8/255/140");
  });
});
