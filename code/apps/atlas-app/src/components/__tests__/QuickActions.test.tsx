// SPDX-License-Identifier: AGPL-3.0-only
//
// The palette's places: rows a reader can tell apart, and the truth when the
// place index did not load. Its active row: the one Enter runs.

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

describe("QuickActions keys pressed before the places are here", () => {
  /** Types words, and holds the place index until `arrive`. */
  function searchSlowly(places: object[]) {
    let arrive!: () => void;
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        await arrived;
        return { ok: true, json: async () => ({ places }) };
      }),
    );
    const onPlace = vi.fn();
    render(<QuickActions actions={[]} onPlace={onPlace} onClose={() => {}} />);
    const box = screen.getByTestId("quick-actions-search");
    fireEvent.change(box, { target: { value: "velmora" } });
    return { arrive, box, onPlace };
  }
  const velmoras = [
    { n: "Velmora", x: -9, y: 38, k: "locality", r: 14 },
    { n: "Velmora Falls", x: -70, y: 44, k: "locality", r: 5 },
  ];
  const first = expect.objectContaining({ label: "Velmora" });

  it("runs the first place after an early Enter, once", async () => {
    const { arrive, box, onPlace } = searchSlowly(velmoras);
    fireEvent.keyDown(box, { key: "Enter" });
    arrive();
    await screen.findAllByRole("option");
    expect(onPlace.mock.calls).toEqual([[first]]);
  });

  it("forgets an early Enter when the words change", async () => {
    const { arrive, box, onPlace } = searchSlowly(velmoras);
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.change(box, { target: { value: "velmo" } });
    arrive();
    await screen.findAllByRole("option");
    expect(onPlace).not.toHaveBeenCalled();
  });

  it("forgets an early Enter when no place matches", async () => {
    const { arrive, box, onPlace } = searchSlowly([
      { n: "Tarnholt", x: 5, y: 50, k: "locality", r: 9 },
    ]);
    fireEvent.keyDown(box, { key: "Enter" });
    arrive();
    await screen.findByText(/no action or place/i);
    fireEvent.change(box, { target: { value: "tarnholt" } });
    await screen.findAllByRole("option");
    expect(onPlace).not.toHaveBeenCalled();
  });

  it("keeps the first place active after an early arrow key", async () => {
    const { arrive, box, onPlace } = searchSlowly(velmoras);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    arrive();
    await screen.findAllByRole("option");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onPlace.mock.calls).toEqual([[first]]);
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
  it("takes the row under the mouse only when the mouse moves", () => {
    render(palette(commands()));
    const row = screen.getByTestId("quick-action-About");
    // What a browser sends when a row opens or scrolls under a still mouse.
    const still = { clientX: 40, clientY: 90 };
    fireEvent.mouseEnter(row, still);
    fireEvent.mouseMove(row, still);
    expect(activeRow()).toBe("Export");
    fireEvent.mouseMove(row, { clientX: 41, clientY: 90 });
    expect(activeRow()).toBe("About");
  });
});
