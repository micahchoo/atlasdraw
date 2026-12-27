// SPDX-License-Identifier: AGPL-3.0-only
//
// The place search box, as a person uses it: one box, places while they
// type, the outside search only when they ask, and a mark on what they pick.
// The two sources are fakes; nothing here touches a network. This file owns
// its fakes (.claude/rules/test-fixtures.md).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import {
  testSession,
  withSession,
} from "../../session/__tests__/sessionFixture";
import { LocalPlaceIndex } from "../../services/placeSearch";
import { GeoSearchControl } from "../GeoSearchControl";

import type { PlaceHit } from "../../services/placeSearch";
import type * as maplibregl from "maplibre-gl";

const PARIS: PlaceHit = {
  lng: 2.35,
  lat: 48.85,
  label: "Paris",
  kind: "city",
  zoom: 11,
};
const ROSSIO: PlaceHit = {
  lng: -9.138,
  lat: 38.714,
  label: "Rossio",
  kind: "station",
  area: "Rua do Amparo, Lisboa, Portugal",
  zoom: 17,
};

const places = vi.fn(async (_words: string) => [] as PlaceHit[]);
const streets = vi.fn(async (_words: string) => [] as PlaceHit[]);

beforeEach(() => {
  places.mockReset().mockResolvedValue([]);
  streets.mockReset().mockResolvedValue([]);
});
afterEach(cleanup);

function open({ withStreets = true } = {}) {
  const map = {
    jumpTo: vi.fn(),
    getZoom: () => 4,
    getCenter: () => ({ lng: 0, lat: 0 }),
    getBounds: () => ({ contains: () => false }),
    getStyle: () => undefined,
  };
  const session = testSession({ map: map as unknown as maplibregl.Map });
  const sources = {
    places: { search: places },
    streets: withStreets ? { search: streets } : null,
  };
  render(withSession(<GeoSearchControl sources={sources} />, session));
  const box = screen.getByRole("combobox", { name: "Search places" });
  fireEvent.focus(box);
  return {
    box,
    map,
    type: (words: string) =>
      fireEvent.change(box, { target: { value: words } }),
    mark: () => session.view.getState().markedPlace,
  };
}

const rows = () => screen.queryAllByRole("option").map((r) => r.textContent);

describe("GeoSearchControl", () => {
  it("has one box: the words stay where they are typed", () => {
    const { box, type } = open();
    type("Edinburgh Waverley");
    expect(screen.getAllByRole("combobox")).toEqual([box]);
    expect((box as HTMLInputElement).value).toBe("Edinburgh Waverley");
  });

  it("shows places while the user types, and asks no outside service", async () => {
    places.mockResolvedValue([PARIS]);
    const { type } = open();
    type("par");
    await waitFor(() => expect(rows()[0]).toBe("Pariscity"));
    expect(rows()).toHaveLength(2);
    expect(rows()[1]).toContain("Search all streets and places for “par”");
    expect(rows()[1]).toMatch(/outside search service/);
    expect(rows()[1]).not.toMatch(/photon|komoot/);
    expect(streets).not.toHaveBeenCalled();
  });

  it("Enter searches all streets and places, before the list has settled too", async () => {
    streets.mockResolvedValue([ROSSIO]);
    const { box, type } = open();
    type("Rossio Lisbon");
    fireEvent.keyDown(box, { key: "Enter" });

    await waitFor(() =>
      expect(rows()).toEqual([
        "Rossiostation · Rua do Amparo, Lisboa, Portugal",
      ]),
    );
    expect(streets).toHaveBeenCalledTimes(1);
  });

  it("Enter goes to a city whose name is the words, and to no other", async () => {
    places.mockResolvedValue([PARIS]);
    const { box, type, mark } = open();
    type("pari");
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(
      screen.getByRole("option", { selected: true }).textContent,
    ).toContain("Search all");

    type("paris");
    await waitFor(() =>
      expect(
        screen.getByRole("option", { selected: true }).textContent,
      ).toContain("Paris"),
    );
    fireEvent.keyDown(box, { key: "Enter" });
    expect(mark()?.name).toBe("Paris");
    expect(streets).not.toHaveBeenCalled();
  });

  it("Enter goes to a city whose name is the words without its accents", async () => {
    places.mockResolvedValue([{ ...PARIS, label: "Diyarbakır" }]);
    const { box, type, mark } = open();
    type("diyarbakir");
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.keyDown(box, { key: "Enter" });
    expect(mark()?.name).toBe("Diyarbakır");
    expect(streets).not.toHaveBeenCalled();
  });

  it("Enter right after the last letter of a city goes there, with no outside search", async () => {
    places.mockImplementation(async (words) =>
      words === "Paris" ? [PARIS] : [],
    );
    const { box, type, mark } = open();
    type("Pari");
    type("Paris");
    // No wait for the clock: only the answer that is already in memory.
    await act(async () => {});
    fireEvent.keyDown(box, { key: "Enter" });

    expect(mark()?.name).toBe("Paris");
    expect(streets).not.toHaveBeenCalled();
  });

  it("the arrow keys pick any row", async () => {
    places.mockResolvedValue([PARIS, { ...PARIS, label: "Parismina" }]);
    const { box, type, mark } = open();
    type("pari");
    await waitFor(() => expect(rows()).toHaveLength(3));
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(mark()?.name).toBe("Parismina");
  });

  it("picking a place marks it, goes there, closes the list and keeps the words", async () => {
    places.mockResolvedValue([PARIS]);
    const { box, map, type, mark } = open();
    type("par");
    fireEvent.click(await screen.findByText("Paris"));
    expect(mark()).toMatchObject({ name: "Paris", lng: 2.35, lat: 48.85 });
    expect(map.jumpTo).toHaveBeenCalledTimes(1);
    expect((box as HTMLInputElement).value).toBe("par");
    expect(rows()).toEqual([]);
  });

  it("after a wrong pick, the list is there again and no search runs", async () => {
    streets.mockResolvedValue([ROSSIO, { ...ROSSIO, label: "Rossio Square" }]);
    const { box, type, mark } = open();
    type("Rossio");
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.click(await screen.findByText("Rossio"));
    expect(mark()?.name).toBe("Rossio");
    expect(rows()).toEqual([]);

    fireEvent.focus(box);
    fireEvent.click(screen.getByText("Rossio Square"));
    expect(mark()?.name).toBe("Rossio Square");
    expect(places).toHaveBeenCalledTimes(1);
    expect(streets).toHaveBeenCalledTimes(1);
  });

  it("the next search takes the old mark away", async () => {
    places.mockResolvedValue([PARIS]);
    const { type, mark } = open();
    type("par");
    fireEvent.click(await screen.findByText("Paris"));
    expect(mark()).not.toBeNull();
    type("r");
    expect(mark()).toBeNull();
  });

  it("Escape closes the list and empties the box", async () => {
    places.mockResolvedValue([PARIS]);
    const { box, type } = open();
    type("par");
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.keyDown(box, { key: "Escape" });
    expect(rows()).toEqual([]);
    expect((box as HTMLInputElement).value).toBe("");
  });

  it("says when nothing was found, and when the service did not answer", async () => {
    const { box, type } = open();
    type("zzzz");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByText(/Nothing found for “zzzz”/)).toBeTruthy();

    streets.mockRejectedValue(new Error("down"));
    type("yyyy");
    fireEvent.keyDown(box, { key: "Enter" });
    expect((await screen.findByRole("alert")).textContent).toMatch(/again/);
    // The way to try again is still there.
    expect(rows()[0]).toContain("Search all streets and places");
  });

  it("downloads the city list when the box is entered: not before, and once", async () => {
    const download = vi.fn(
      async () =>
        ({
          ok: true,
          json: async () => ({
            places: [{ n: "Paris", x: 2.35, y: 48.85, k: "locality", r: 13 }],
          }),
        } as Response),
    );
    const sources = {
      places: new LocalPlaceIndex("/places-index.json", download),
      streets: null,
    };
    render(withSession(<GeoSearchControl sources={sources} />, testSession()));
    const box = screen.getByRole("combobox", { name: "Search places" });
    expect(download).not.toHaveBeenCalled();

    fireEvent.focus(box);
    expect(download).toHaveBeenCalledTimes(1);

    fireEvent.blur(box);
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: "par" } });
    expect(await screen.findByText("Paris")).toBeTruthy();
    expect(download).toHaveBeenCalledTimes(1);
  });

  it("offers no outside search in a build without one", async () => {
    const { type } = open({ withStreets: false });
    type("zzzz");
    expect(await screen.findByText(/Nothing found/)).toBeTruthy();
    expect(rows()).toEqual([]);
  });
});
