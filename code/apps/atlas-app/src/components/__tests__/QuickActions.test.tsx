// SPDX-License-Identifier: AGPL-3.0-only
//
// The palette's places: rows a reader can tell apart, and the truth when the
// place index did not load.

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { QuickActions } from "../QuickActions";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function search(words: string, response: object) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => response),
  );
  render(<QuickActions actions={[]} onPlace={() => {}} onClose={() => {}} />);
  fireEvent.change(screen.getByTestId("quick-actions-search"), {
    target: { value: words },
  });
}

describe("QuickActions places", () => {
  it("says which of two places with one name is the city", async () => {
    search("são paulo", {
      ok: true,
      json: async () => ({
        places: [
          { n: "São Paulo", x: -48.4, y: -22.1, k: "region", r: 15 },
          { n: "São Paulo", x: -46.6, y: -23.5, k: "locality", r: 14 },
        ],
      }),
    });
    const rows = await screen.findAllByRole("option");
    expect(rows.map((r) => r.textContent)).toEqual([
      "Go to São Pauloregion",
      "Go to São Paulocity",
    ]);
  });

  it("does not say that no place matches when the places did not load", async () => {
    search("Lisbon", { ok: false, status: 503 });
    expect(await screen.findByText(/search failed/i)).toBeTruthy();
    expect(screen.queryByText(/no action or place/i)).toBeNull();
  });
});

describe("QuickActions commands", () => {
  const commands = () =>
    ["Export", "Share", "About"].map((label) => ({
      id: label,
      label,
      category: "File",
      onSelect: vi.fn(),
    }));
  const palette = (actions: ReturnType<typeof commands>) => (
    <QuickActions actions={actions} onPlace={() => {}} onClose={() => {}} />
  );
  const activeRow = () =>
    screen.getByRole("option", { selected: true }).textContent;

  it("keeps the active row when the app makes its commands again", () => {
    const { rerender } = render(palette(commands()));
    const box = screen.getByTestId("quick-actions-search");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(activeRow()).toBe("Share");
    rerender(palette(commands()));
    expect(activeRow()).toBe("Share");
  });

  it("goes back to the first row when the words change", () => {
    render(palette(commands()));
    const box = screen.getByTestId("quick-actions-search");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.change(box, { target: { value: "e" } });
    expect(activeRow()).toBe("Export");
  });
});
