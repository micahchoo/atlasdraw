// SPDX-License-Identifier: AGPL-3.0-only
//
// The place mark: where the camera goes, what the pin gets, and what the user
// reads when the browser does not say where they are. This file owns its
// fakes (.claude/rules/test-fixtures.md).

import { afterEach, describe, expect, it, vi } from "vitest";

import { CaptureUpdateAction } from "@atlasdraw/element";
import { shapeCenter, toLngLat } from "@atlasdraw/geo";

import { createDocumentStore } from "../state/document";
import { readPinDetails } from "../state/pinDetails";

import { createSession } from "./EditorSession";
import { putPinAtMark, showPlace, showWhereIAm } from "./places";

import type { ExcalidrawImperativeAPI } from "@atlasdraw/excalidraw";
import type { CaptureUpdateActionType } from "@atlasdraw/element";
import type { ExcalidrawElement } from "@atlasdraw/element/types";
import type * as maplibregl from "maplibre-gl";

const ROSSIO = { name: "Rossio", lng: -9.138, lat: 38.714, zoom: 17 };

interface SceneChange {
  elements?: readonly ExcalidrawElement[];
  appState?: { selectedElementIds?: Readonly<Record<string, true>> };
  captureUpdate?: CaptureUpdateActionType;
}

function editor({ zoom = 4, inView = false, moving = false } = {}) {
  const map = {
    flyTo: vi.fn(),
    jumpTo: vi.fn(),
    getZoom: () => zoom,
    getBounds: () => ({ contains: () => inView }),
    isMoving: () => moving,
  };
  let elements: readonly ExcalidrawElement[] = [];
  let selected: Readonly<Record<string, true>> = {};
  const api = {
    getSceneElementsIncludingDeleted: () => elements,
    getAppState: () => ({ multiElement: null }),
    updateScene: vi.fn((next: SceneChange) => {
      elements = next.elements ?? elements;
      selected = next.appState?.selectedElementIds ?? selected;
    }),
  };
  const notify = { success: vi.fn(), error: vi.fn() };
  const store = createDocumentStore();
  const session = createSession({
    store,
    scene: null as never,
    notify,
    map: map as unknown as maplibregl.Map,
  });
  session.view.getState().setApi(api as unknown as ExcalidrawImperativeAPI);
  return {
    session,
    map,
    api,
    notify,
    mark: () => session.view.getState().markedPlace,
    elements: () => elements,
    selected: () => selected,
    world: () => store.getState().doc.snapshot().world,
  };
}

describe("showPlace", () => {
  it("goes to the place at once and marks it", () => {
    const e = editor();
    showPlace(e.session, ROSSIO);
    expect(e.map.jumpTo).toHaveBeenCalledWith({
      center: [-9.138, 38.714],
      zoom: 17,
    });
    expect(e.map.flyTo).not.toHaveBeenCalled();
    expect(e.mark()?.name).toBe("Rossio");
  });

  it("goes at once from the whole world, where every place is in view", () => {
    const e = editor({ zoom: 1, inView: true });
    showPlace(e.session, { ...ROSSIO, zoom: 11 });
    expect(e.map.jumpTo).toHaveBeenCalledTimes(1);
    expect(e.map.flyTo).not.toHaveBeenCalled();
  });

  it("flies to a place in view that is at most two zoom levels closer", () => {
    const e = editor({ zoom: 15, inView: true });
    showPlace(e.session, ROSSIO);
    expect(e.map.flyTo).toHaveBeenCalledTimes(1);
    expect(e.map.jumpTo).not.toHaveBeenCalled();
  });

  it("never goes farther out when the place is already in view", () => {
    const e = editor({ zoom: 18.2, inView: true });
    showPlace(e.session, ROSSIO);
    expect(e.map.flyTo.mock.calls[0][0].zoom).toBe(18.2);
  });

  it("goes out to a place that is not in view", () => {
    const e = editor({ zoom: 18.2, inView: false });
    showPlace(e.session, { ...ROSSIO, zoom: 11 });
    expect(e.map.jumpTo.mock.calls[0][0].zoom).toBe(11);
  });

  it("writes nothing into the map: no element, no change to save", () => {
    const e = editor();
    showPlace(e.session, ROSSIO);
    expect(e.api.updateScene).not.toHaveBeenCalled();
    expect(e.session.history.dirty).toBe(false);
  });
});

describe("putPinAtMark", () => {
  it("drops one pin with the name of the place, there, selected, in one step", () => {
    const e = editor();
    showPlace(e.session, ROSSIO);

    putPinAtMark(e.session);

    const steps = e.api.updateScene.mock.calls.filter(
      ([change]) => change.captureUpdate !== CaptureUpdateAction.NEVER,
    );
    expect(steps).toHaveLength(1);
    expect(e.elements()).toHaveLength(1);
    const [pin] = e.elements();
    expect(e.selected()).toEqual({ [pin.id]: true });
    expect(pin.customData).toMatchObject({ tool: "pin" });
    expect(readPinDetails(pin.customData)).toEqual({ title: "Rossio" });
    const at = toLngLat(e.world(), shapeCenter(pin));
    expect(at.lng).toBeCloseTo(-9.138, 6);
    expect(at.lat).toBeCloseTo(38.714, 6);
    expect(e.mark()).toBeNull();
  });
});

it("a pin put before the camera arrives has the size it has on arrival", () => {
  const width = (state: Parameters<typeof editor>[0]) => {
    const e = editor(state);
    showPlace(e.session, ROSSIO);
    putPinAtMark(e.session);
    return e.elements()[0].width;
  };
  expect(width({ zoom: 15, inView: true, moving: true })).toBe(
    width({ zoom: 17 }),
  );
});

describe("showWhereIAm", () => {
  afterEach(() => vi.unstubAllGlobals());

  type Ask = (
    ok: (p: { coords: object }) => void,
    no: (e: { code: number }) => void,
  ) => void;
  const browserAnswers = (getCurrentPosition: Ask) =>
    vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });

  it("marks where the browser says the user is", () => {
    browserAnswers((ok) =>
      ok({ coords: { longitude: -9.14, latitude: 38.71, accuracy: 20 } }),
    );
    const e = editor();
    showWhereIAm(e.session);
    expect(e.mark()).toMatchObject({ name: "I am here", lng: -9.14 });
    expect(e.mark()?.note).toBeUndefined();
    expect(e.map.jumpTo.mock.calls[0][0].zoom).toBe(16);
  });

  it.each([
    ["metric", "4 km"],
    ["imperial", "3 mi"],
  ] as const)(
    "shows the whole area, and says so, when the browser knows only roughly (%s)",
    (units, about) => {
      browserAnswers((ok) =>
        ok({ coords: { longitude: -9.14, latitude: 38.71, accuracy: 4200 } }),
      );
      const e = editor();
      e.session.view.setState({ units });
      showWhereIAm(e.session);
      expect(e.mark()?.note).toBe(`Within about ${about} of here`);
      expect(e.map.jumpTo.mock.calls[0][0].zoom).toBeLessThan(13);
    },
  );

  it.each([
    ["refused", 1, /blocks|allow/i],
    ["unknown", 2, /search for/i],
    ["slow", 3, /search for/i],
  ])("says what to do when the position is %s", (_name, code, words) => {
    browserAnswers((_ok, no) => no({ code }));
    const e = editor();
    showWhereIAm(e.session);
    expect(e.notify.error).toHaveBeenCalledWith(expect.stringMatching(words));
    expect(e.mark()).toBeNull();
    expect(e.session.view.getState().locating).toBe(false);
  });

  it("asks once while the browser looks", () => {
    const ask = vi.fn();
    browserAnswers(ask);
    const e = editor();
    showWhereIAm(e.session);
    showWhereIAm(e.session);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(e.session.view.getState().locating).toBe(true);
  });
});
