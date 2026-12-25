// SPDX-License-Identifier: AGPL-3.0-only
//
// The status bar says what is news, in words: the saved state always, the
// connection only when there is none.

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { StatusBar } from "../StatusBar";

afterEach(cleanup);

describe("StatusBar words", () => {
  it("says whether the map is saved", () => {
    const { rerender } = render(<StatusBar map={null} />);
    expect(screen.getByTestId("status-bar-saved").textContent).toBe("Saved");
    rerender(<StatusBar map={null} dirty />);
    expect(screen.getByTestId("status-bar-saved").textContent).toBe(
      "Not saved",
    );
  });

  it("names the connection only while there is none", () => {
    render(<StatusBar map={null} />);
    expect(screen.queryByTestId("status-bar-offline")).toBeNull();
    act(() => void window.dispatchEvent(new Event("offline")));
    expect(screen.getByTestId("status-bar-offline").textContent).toBe(
      "Offline",
    );
    act(() => void window.dispatchEvent(new Event("online")));
    expect(screen.queryByTestId("status-bar-offline")).toBeNull();
  });
});
