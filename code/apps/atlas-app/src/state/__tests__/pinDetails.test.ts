// @vitest-environment node
// SPDX-License-Identifier: AGPL-3.0-only
//
// Pin details: what a pin may carry (title, description, link, photo), the
// one reading of them that every path shares, and the gate's repair of a
// pin from a stranger.

import { describe, expect, it } from "vitest";

import {
  documentFrame,
  sceneUnitsPerPixel,
  toLngLat,
  toScene,
} from "@atlasdraw/geo";

import type { ExcalidrawElement } from "@atlasdraw/element/types";

import {
  PIN_FINGER_REACH_PX,
  PIN_LIMITS,
  elementFileIds,
  photoUrlOf,
  pinAt,
  pinAtPoint,
  readPinDetails,
  safeLink,
  selectedPin,
  setPinDetails,
  withPinDetails,
} from "../pinDetails";
import { checkElement } from "../recordChecks";

import { makeFakeExcalidraw } from "./fixtures/documentWorld";

// The links an attacker writes. The rule against script URLs is for code
// that follows them; these are refused.
const SCRIPT_LINK = "javascript:alert(1)";

describe("safeLink", () => {
  it("keeps an http or https address", () => {
    expect(safeLink("https://example.org/a?b=1")).toBe(
      "https://example.org/a?b=1",
    );
    expect(safeLink("  http://example.org  ")).toBe("http://example.org/");
  });

  it.each([
    SCRIPT_LINK,
    SCRIPT_LINK.toUpperCase(),
    "data:text/html,<script>alert(1)</script>",
    "vbscript:x",
    "/relative/path",
    "//example.org",
    "ftp://example.org",
    "",
  ])("refuses %j", (text) => {
    expect(safeLink(text)).toBeNull();
  });

  it("refuses an address over the cap", () => {
    expect(
      safeLink(`https://example.org/${"a".repeat(PIN_LIMITS.link)}`),
    ).toBeNull();
  });
});

describe("readPinDetails", () => {
  it("reads the four fields", () => {
    expect(
      readPinDetails({
        pin: {
          title: "Well",
          description: "Dug 1902.\nStill used.",
          link: "https://example.org/well",
          photo: "file-1",
        },
      }),
    ).toEqual({
      title: "Well",
      description: "Dug 1902.\nStill used.",
      link: "https://example.org/well",
      photo: "file-1",
    });
  });

  it("drops each field that is wrong, and keeps the rest", () => {
    expect(
      readPinDetails({
        pin: {
          title: "x".repeat(PIN_LIMITS.title + 1),
          description: 5,
          link: SCRIPT_LINK,
          photo: "",
          extra: "<img onerror=alert(1)>",
        },
      }),
    ).toEqual({});
    expect(readPinDetails({ pin: { title: "Ok", link: "nope" } })).toEqual({
      title: "Ok",
    });
  });

  it("is empty for no customData, no pin, or a pin that is not an object", () => {
    expect(readPinDetails(undefined)).toEqual({});
    expect(readPinDetails({})).toEqual({});
    expect(readPinDetails({ pin: "Well" })).toEqual({});
    expect(readPinDetails({ pin: ["Well"] })).toEqual({});
  });
});

describe("withPinDetails", () => {
  it("writes the fields that are set and keeps the other customData", () => {
    const customData = { tool: "pin", atlas: { unit: 2 }, _data: { a: 1 } };
    expect(
      withPinDetails(customData, { title: "Well", description: "" }),
    ).toEqual({ ...customData, pin: { title: "Well" } });
  });

  it("removes the record when no field is set", () => {
    expect(
      withPinDetails({ tool: "pin", pin: { title: "Well" } }, { title: " " }),
    ).toEqual({ tool: "pin" });
  });
});

const frame = documentFrame(13.4, 52.5);

/** A pin as seedToElement makes it: 16 px at zoom `z`, centred on lng/lat. */
function pin(
  id: string,
  lng: number,
  lat: number,
  z: number,
  extra: Record<string, unknown> = {},
): ExcalidrawElement {
  const d = 16 * sceneUnitsPerPixel(frame, z);
  const c = toScene(frame, lng, lat);
  return {
    id,
    type: "ellipse",
    x: c.x - d / 2,
    y: c.y - d / 2,
    width: d,
    height: d,
    version: 1,
    isDeleted: false,
    customData: { tool: "pin", ...extra },
  } as unknown as ExcalidrawElement;
}

describe("pinAt", () => {
  const a = pin("a", 13.4, 52.5, 12);
  const b = pin("b", 13.4, 52.5, 12);
  const ellipse = { ...pin("c", 13.5, 52.5, 12), customData: {} };

  it("finds the topmost pin under the point", () => {
    expect(pinAt([a, b], frame, { lng: 13.4, lat: 52.5 }, 12)?.id).toBe("b");
  });

  it("finds nothing beside a pin, and never a plain ellipse", () => {
    expect(pinAt([a], frame, { lng: 13.45, lat: 52.5 }, 12)).toBeNull();
    expect(
      pinAt(
        [ellipse as ExcalidrawElement],
        frame,
        { lng: 13.5, lat: 52.5 },
        12,
      ),
    ).toBeNull();
  });

  it("skips a deleted pin", () => {
    const gone = { ...a, isDeleted: true } as ExcalidrawElement;
    expect(pinAt([gone], frame, { lng: 13.4, lat: 52.5 }, 12)).toBeNull();
  });
});

describe("pinAt, with a reach", () => {
  // Zoom 12; a pin made there is 16 px wide.
  const px = sceneUnitsPerPixel(frame, 12);
  const place = (dx: number, dy = 0) => {
    const c = toScene(frame, 13.4, 52.5);
    return toLngLat(frame, { x: c.x + dx * px, y: c.y + dy * px });
  };
  const a = pin("a", 13.4, 52.5, 12);

  it("a finger opens a pin from 20 px away, a mouse from beside it", () => {
    expect(pinAt([a], frame, place(20), 12)).toBeNull();
    expect(pinAt([a], frame, place(20), 12, PIN_FINGER_REACH_PX)?.id).toBe("a");
  });

  it("reaches as far when the map is zoomed out and only the dot is left", () => {
    const far = pin("far", 13.4, 52.5, 20);
    expect(pinAt([far], frame, place(19), 12, PIN_FINGER_REACH_PX)?.id).toBe(
      "far",
    );
  });

  it("of two pins in reach, opens the nearer", () => {
    const { lng, lat } = place(24);
    const b = pin("b", lng, lat, 12);
    const at = (dx: number) =>
      pinAt([a, b], frame, place(dx), 12, PIN_FINGER_REACH_PX)?.id;
    expect(at(9)).toBe("a");
    expect(at(15)).toBe("b");
  });

  it("does not open a pin the user hid", () => {
    const hidden = pin("h", 13.4, 52.5, 12, { atlas: { hidden: true } });
    expect(pinAt([hidden], frame, place(0), 12)).toBeNull();
  });
});

describe("pinAtPoint", () => {
  const a = pin("a", 13.4, 52.5, 12);
  /** A map that draws the title of "a" from (100, 40) to (160, 60). */
  const map = (titles = true) => ({
    unproject: () => ({ lng: 0, lat: 0 }),
    getZoom: () => 12,
    getLayer: () => (titles ? {} : undefined),
    queryRenderedFeatures: ([[x0, y0], [x1, y1]]: [
      [number, number],
      [number, number],
    ]) =>
      x1 >= 100 && x0 <= 160 && y1 >= 40 && y0 <= 60
        ? [{ properties: { id: "a" } }]
        : [],
  });

  it("a click on the title of a pin finds the pin", () => {
    expect(pinAtPoint(map(), [a], frame, { x: 130, y: 50 })?.id).toBe("a");
    expect(pinAtPoint(map(), [a], frame, { x: 130, y: 90 })).toBeNull();
  });

  it("asks for no title where the map draws none", () => {
    expect(pinAtPoint(map(false), [a], frame, { x: 130, y: 50 })).toBeNull();
  });
});

describe("elementFileIds", () => {
  it("names an image's file and a pin's photo", () => {
    expect(
      elementFileIds({
        type: "image",
        fileId: "img",
        isDeleted: false,
      } as unknown as ExcalidrawElement),
    ).toEqual(["img"]);
    expect(
      elementFileIds(pin("p", 0, 0, 3, { pin: { photo: "photo" } })),
    ).toEqual(["photo"]);
  });

  it("names nothing for a deleted element", () => {
    expect(
      elementFileIds({
        ...pin("p", 0, 0, 3, { pin: { photo: "photo" } }),
        isDeleted: true,
      } as ExcalidrawElement),
    ).toEqual([]);
  });
});

describe("the gate repairs a pin from a stranger", () => {
  const record = (pinRecord: unknown) => ({
    id: "p1",
    type: "ellipse",
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    version: 1,
    versionNonce: 1,
    isDeleted: false,
    customData: { tool: "pin", pin: pinRecord },
  });

  it("drops a script link and keeps the title", () => {
    const el = checkElement(record({ title: "Well", link: SCRIPT_LINK }));
    expect(el?.customData).toEqual({ tool: "pin", pin: { title: "Well" } });
  });

  it("removes a pin record with nothing valid in it", () => {
    const el = checkElement(record({ link: 5 }));
    expect(el?.customData).toEqual({ tool: "pin" });
  });

  it("keeps a valid pin record as it is", () => {
    const details = { title: "Well", link: "https://example.org/" };
    expect(checkElement(record(details))?.customData).toEqual({
      tool: "pin",
      pin: details,
    });
  });
});

describe("photoUrlOf", () => {
  const PNG = "data:image/png;base64,AAAA";

  it("is the data URL of the photo's file", () => {
    expect(photoUrlOf({ photo: "f" }, { f: { dataURL: PNG } })).toBe(PNG);
  });

  it("is null for no photo, a missing file, or a URL that is not an image's data", () => {
    expect(photoUrlOf({}, { f: { dataURL: PNG } })).toBeNull();
    expect(photoUrlOf({ photo: "g" }, { f: { dataURL: PNG } })).toBeNull();
    expect(
      photoUrlOf({ photo: "f" }, { f: { dataURL: "https://x.example/p.png" } }),
    ).toBeNull();
  });
});

describe("selectedPin", () => {
  const fx = () =>
    makeFakeExcalidraw([
      pin("p", 13.4, 52.5, 12) as never,
      { ...pin("e", 13.4, 52.5, 12), customData: {} } as never,
    ]);

  it("is the pin when it is the one selected element", () => {
    const { api } = fx();
    api.updateScene({ appState: { selectedElementIds: { p: true } } as never });
    expect(selectedPin(api)?.id).toBe("p");
  });

  it("is null for no selection, two elements, or an ellipse that is no pin", () => {
    const { api } = fx();
    expect(selectedPin(api)).toBeNull();
    api.updateScene({
      appState: { selectedElementIds: { p: true, e: true } } as never,
    });
    expect(selectedPin(api)).toBeNull();
    api.updateScene({ appState: { selectedElementIds: { e: true } } as never });
    expect(selectedPin(api)).toBeNull();
  });
});

describe("setPinDetails", () => {
  const PNG = "data:image/png;base64,AAAA";

  function setup() {
    const fx = makeFakeExcalidraw([
      pin("p", 13.4, 52.5, 12, { atlas: { unit: 2 } }) as never,
    ]);
    const captured: unknown[] = [];
    const update = fx.api.updateScene.bind(fx.api);
    fx.api.updateScene = ((o: { captureUpdate?: unknown }) => {
      captured.push(o.captureUpdate);
      update(o as never);
    }) as typeof fx.api.updateScene;
    return { ...fx, captured };
  }

  it("writes the details as one undoable step, with a new version", () => {
    const { api, all, captured } = setup();
    const before = all()[0] as unknown as { version: number };
    setPinDetails(api, "p", { title: "Well", link: "https://example.org/" });

    const el = all()[0] as unknown as {
      version: number;
      customData: Record<string, unknown>;
    };
    expect(el.customData).toEqual({
      tool: "pin",
      atlas: { unit: 2 },
      pin: { title: "Well", link: "https://example.org/" },
    });
    expect(el.version).toBeGreaterThan(before.version);
    expect(captured).toEqual(["IMMEDIATELY"]);
  });

  it("adds the photo as a drawing file and names it on the pin", () => {
    const { api, all } = setup();
    setPinDetails(
      api,
      "p",
      { title: "Well" },
      { id: "pin-photo-1", mimeType: "image/png", dataURL: PNG },
    );

    const photo = readPinDetails(
      (all()[0] as unknown as { customData: unknown }).customData,
    ).photo;
    expect(photo).toBeTruthy();
    expect(photoUrlOf({ photo }, api.getFiles())).toBe(PNG);
  });

  it("makes no step when nothing changed, so undo never does nothing", () => {
    const { api, all, captured } = setup();
    const before = all();
    setPinDetails(api, "p", { title: "", description: "" });
    expect(all()).toBe(before);
    expect(captured).toEqual([]);
  });

  it("does nothing for an id that is no pin", () => {
    const { api, all, captured } = setup();
    const before = all();
    setPinDetails(api, "nope", { title: "Well" });
    expect(all()).toBe(before);
    expect(captured).toEqual([]);
  });
});
