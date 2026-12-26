import { render as renderNow } from "@testing-library/react";
import React from "react";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { act, render, waitFor } from "./test-utils";

import type { ReadOnlySceneAPI } from "../components/ReadOnlyScene";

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
  vi.useRealTimers();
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

  it("does not wait for idle when the text needs it, and a failed download does not stop the other fonts", async () => {
    vi.resetModules();
    vi.doMock("../fonts/Xiaolai", () => {
      throw new Error("offline");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { Fonts } = await import("../fonts/Fonts");

    await Fonts.loadElementsFonts([
      API.createElement({ type: "text", text: JAPANESE }),
    ]);
    expect(logged).toHaveBeenCalled();
    expect(faces.size).toBeGreaterThan(0);
    expect(cjkFaces()).toHaveLength(0);
  }, 30_000);

  describe("for a reader", () => {
    beforeEach(() => {
      document.fonts.addEventListener = vi.fn();
      document.fonts.removeEventListener = vi.fn();
      vi.stubGlobal(
        "ResizeObserver",
        class {
          observe() {}
          disconnect() {}
        },
      );
    });

    const open = async () => {
      // The page keeps the table once it has it.
      vi.resetModules();
      const { ReadOnlyScene } = await import("../components/ReadOnlyScene");
      let api!: ReadOnlySceneAPI;
      renderNow(<ReadOnlyScene onAPI={(a) => a && (api = a)} />);
      return api;
    };
    const show = (api: ReadOnlySceneAPI, text: string) =>
      act(async () =>
        api.updateScene({
          elements: [
            {
              ...API.createElement({ type: "text", text }),
              index: "a0" as any,
            },
          ],
        }),
      );

    it("waits for the host, then leaves the choice of files to the browser", async () => {
      const api = await open();
      await show(api, `Kyoto ${JAPANESE}`);
      await waitFor(() => expect(load).toHaveBeenCalled());
      // The first import of the table, had one started, is over after this.
      await import("../fonts/Xiaolai");
      await new Promise((resolve) => setImmediate(resolve));
      expect(faces.size).toBeGreaterThan(0);
      expect(cjkFaces()).toHaveLength(0);

      await act(async () => api.loadCJKFont());
      await waitFor(() => expect(cjkFaces()).toHaveLength(209));
      const asked = load.mock.calls.map(([, text]) => text).join("");
      expect(asked).toContain("K");
      expect(asked).not.toContain(JAPANESE[0]);
    }, 30_000);

    it("comes with text that arrives after the host allowed it", async () => {
      const api = await open();
      await act(async () => api.loadCJKFont());
      await show(api, "Kyoto");
      await waitFor(() => expect(faces.size).toBeGreaterThan(0));

      await show(api, JAPANESE);
      await waitFor(() => expect(cjkFaces()).toHaveLength(209), {
        timeout: 20_000,
      });
    }, 30_000);
  });

  describe("after the editor is gone", () => {
    /** Unmount, and forget every face the editor added to the page. */
    const close = (unmount: () => void) => {
      unmount();
      faces.clear();
    };

    /** The table has arrived, and what waited for it has run. */
    const settle = async () => {
      await import("../fonts/Xiaolai");
      await new Promise((resolve) => setImmediate(resolve));
    };

    it("does not start the idle load", async () => {
      const { unmount } = await render(<Excalidraw />);
      await waitFor(() => expect(whenIdle).not.toHaveLength(0));

      close(unmount);
      whenIdle.forEach((run) => run());
      await settle();
      expect(faces.size).toBe(0);
    }, 30_000);

    it("does not start it from the timer of a browser without requestIdleCallback", async () => {
      vi.stubGlobal("requestIdleCallback", undefined);
      vi.useFakeTimers({
        toFake: ["setTimeout", "clearTimeout"],
        shouldAdvanceTime: true,
      });
      const { unmount } = await render(<Excalidraw />);

      close(unmount);
      vi.advanceTimersByTime(2000);
      await settle();
      expect(faces.size).toBe(0);
    }, 30_000);

    it("does not go on with an idle load that waits for the font table", async () => {
      const { unmount } = await render(<Excalidraw />);
      await waitFor(() => expect(whenIdle).not.toHaveLength(0));

      whenIdle.forEach((run) => run());
      close(unmount);
      await settle();
      expect(faces.size).toBe(0);
    }, 30_000);

    it("does not plan an idle load when the map arrives late", async () => {
      let open!: (map: null) => void;
      const map = vi.fn(() => new Promise<null>((r) => (open = r)));
      const { unmount } = renderNow(<Excalidraw initialData={map} />);
      await waitFor(() => expect(map).toHaveBeenCalled());

      close(unmount);
      await act(async () => open(null));
      await settle();
      expect(whenIdle).toHaveLength(0);
      expect(faces.size).toBe(0);
    }, 30_000);

    it("still loads the font in the next editor, and in one that React mounts twice", async () => {
      const first = await render(<Excalidraw />);
      close(first.unmount);
      whenIdle = [];

      await render(
        <React.StrictMode>
          <Excalidraw />
        </React.StrictMode>,
      );
      await waitFor(() => expect(whenIdle).not.toHaveLength(0));
      faces.clear();
      whenIdle.forEach((run) => run());
      await waitFor(() => expect(cjkFaces()).toHaveLength(209), {
        timeout: 20_000,
      });
    }, 30_000);
  });
});
