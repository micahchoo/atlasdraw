// SPDX-License-Identifier: AGPL-3.0-only
// What the crash screen says, through App: the reader's page did not load its
// code, and the editor stopped while it was open. The two causes need two
// texts, because only the second one can have changes to save.

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { App } from "../../App";

vi.mock("../EmbedView", () => {
  throw new TypeError("Failed to fetch dynamically imported module");
});
vi.mock("../MapEditor", () => ({
  MapEditor: () => {
    throw new Error("boom");
  },
}));

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const openAt = (pathname: string) => {
  vi.stubGlobal("location", { ...window.location, pathname, hash: "" });
  render(<App />);
};

it("names the connection, not saved changes, when a page's code did not load", async () => {
  openAt("/m");

  await screen.findByText(
    "A part of Atlasdraw did not load. Check your connection, then reload.",
  );
  expect(screen.queryByText(/your changes/i)).toBeNull();
  expect(screen.getByRole("button", { name: "Reload Atlasdraw" })).toBeTruthy();
});

it("says that the changes are saved when the editor stops", async () => {
  openAt("/");

  await screen.findByText(/unexpected error\. Your changes are saved/);
  expect(screen.queryByText(/did not load/)).toBeNull();
});
