// SPDX-License-Identifier: AGPL-3.0-only

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { returnFocusTo } from "./focusReturn";

describe("returnFocusTo", () => {
  beforeEach(() => {
    document.body.innerHTML = `<button>Share</button>
      <div class="excalidraw-container" tabindex="0"></div>`;
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });
  const button = () => document.querySelector("button")!;
  const drawing = () => document.querySelector(".excalidraw-container");

  it("focuses the element it is given", () => {
    returnFocusTo(button());
    expect(document.activeElement).toBe(button());
  });

  it("focuses the drawing when there is no element", () => {
    returnFocusTo(null);
    expect(document.activeElement).toBe(drawing());
  });

  it("focuses the drawing when the element has left the page", () => {
    const gone = button();
    gone.remove();
    returnFocusTo(gone);
    expect(document.activeElement).toBe(drawing());
  });
});
