// SPDX-License-Identifier: AGPL-3.0-only
// AriaAnnouncer tests.
//
// Asserts:
//  - Renders an aria-live="polite" region.
//  - announce("text") updates the region's textContent (after the reset tick).
//  - Two announcements in quick succession both register.
//  - The same announcement twice is announced twice.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

import { AriaAnnouncer, useAnnouncerStore } from "../AriaAnnouncer";

beforeEach(() => {
  // Reset store between tests.
  useAnnouncerStore.setState({ message: "", seq: 0 });
});

afterEach(() => {
  cleanup();
});

async function flush(): Promise<void> {
  // The component clears then setTimeout(…, 0)s the new message — await two
  // microtasks plus a macrotask to let it settle.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 5));
  });
}

describe("AriaAnnouncer", () => {
  it("renders a single aria-live polite region", () => {
    render(<AriaAnnouncer />);
    const region = screen.getByTestId("aria-announcer");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.getAttribute("role")).toBe("status");
    expect(region.getAttribute("aria-atomic")).toBe("true");
  });

  it('announce("text") updates the region textContent', async () => {
    render(<AriaAnnouncer />);
    await act(async () => {
      useAnnouncerStore.getState().announce("Hello");
    });
    await flush();
    expect(screen.getByTestId("aria-announcer").textContent).toBe("Hello");
  });

  it("two announcements in quick succession both register (second wins)", async () => {
    render(<AriaAnnouncer />);
    await act(async () => {
      useAnnouncerStore.getState().announce("First");
    });
    await flush();
    expect(screen.getByTestId("aria-announcer").textContent).toBe("First");

    await act(async () => {
      useAnnouncerStore.getState().announce("Second");
    });
    await flush();
    expect(screen.getByTestId("aria-announcer").textContent).toBe("Second");
  });

  it("a repeated message empties the region first, so it is read again", async () => {
    render(<AriaAnnouncer />);
    act(() => useAnnouncerStore.getState().announce("Layer shown"));
    await flush();
    const region = screen.getByTestId("aria-announcer");
    expect(region.textContent).toBe("Layer shown");

    // A screen reader reads a change. The same words set again are none.
    act(() => useAnnouncerStore.getState().announce("Layer shown"));
    expect(region.textContent).toBe("");
    await flush();
    expect(region.textContent).toBe("Layer shown");
  });
});
