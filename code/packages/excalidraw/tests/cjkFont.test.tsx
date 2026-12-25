import React from "react";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { render, waitFor } from "./test-utils";

const JAPANESE = "日本";

/** The page's font set: what the browser can draw with. */
let faces: Set<FontFace>;
let load: ReturnType<typeof vi.fn>;
let whenIdle: (() => void)[];

const cjkFaces = () => [...faces].filter((f) => f.family === "Xiaolai");

beforeEach(() => {
  faces = new Set();
  whenIdle = [];
  load = vi.fn(async () => []);
  vi.spyOn(document.fonts, "has").mockImplementation((f) => faces.has(f));
  vi.spyOn(document.fonts, "add").mockImplementation((f) => {
    faces.add(f);
    return document.fonts;
  });
  vi.spyOn(document.fonts, "check").mockReturnValue(false);
  vi.spyOn(document.fonts, "load").mockImplementation(load as any);
  vi.stubGlobal("requestIdleCallback", (cb: () => void) => whenIdle.push(cb));
});

afterEach(() => {
  vi.doUnmock("../fonts/Xiaolai");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the CJK font", () => {
  it("waits for an idle browser on a map without CJK text, then serves text added meanwhile", async () => {
    await render(<Excalidraw />);
    await waitFor(() => expect(faces.size).toBeGreaterThan(0));
    expect(cjkFaces()).toHaveLength(0);

    API.setElements([API.createElement({ type: "text", text: JAPANESE })]);
    whenIdle.forEach((run) => run());

    // a busy machine needs more than a second for the first import of 209 files
    await waitFor(
      () => expect(load).toHaveBeenCalledWith(expect.any(String), JAPANESE),
      { timeout: 20_000 },
    );
    expect(cjkFaces()).toHaveLength(209);
  }, 30_000);

  it("does not wait for idle when the text needs it, and tries again after a failed download", async () => {
    vi.resetModules();
    vi.doMock("../fonts/Xiaolai", () => {
      throw new Error("offline");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { Fonts } = await import("../fonts/Fonts");
    const text = [API.createElement({ type: "text", text: JAPANESE })];

    // the other fonts still load
    await Fonts.loadElementsFonts(text);
    expect(logged).toHaveBeenCalled();
    expect(faces.size).toBeGreaterThan(0);
    expect(cjkFaces()).toHaveLength(0);

    vi.doUnmock("../fonts/Xiaolai");
    await Fonts.loadElementsFonts(text);
    expect(cjkFaces()).toHaveLength(209);
  }, 30_000);
});
