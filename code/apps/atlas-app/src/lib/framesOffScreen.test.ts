// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { drawOffScreen } from "./framesOffScreen";

const EMBED = { pathname: "/embed", hash: "" };
const SHARED = { pathname: "/m", hash: "" };

/** The browser's frames: they come only when `show` is called. */
let show: () => void;
let visibility: DocumentVisibilityState;

beforeEach(() => {
  vi.useFakeTimers();
  const asked = new Map<number, FrameRequestCallback>();
  let last = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    asked.set(++last, callback);
    return last;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => asked.delete(id));
  vi.stubGlobal("parent", {});
  show = () => {
    const callbacks = [...asked.values()];
    asked.clear();
    callbacks.forEach((callback) => callback(0));
  };
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility,
  );
});

/** The workers that the page made and did not end. */
const workers = new Set<Worker>();

/**
 * jsdom has no Worker. This one runs the source that the page gives it. The
 * timers of the page itself never fire: a background tab has them once a second.
 */
function withWorkers() {
  let source = "";
  vi.stubGlobal(
    "Blob",
    class {
      constructor(parts: string[]) {
        source = parts.join("");
      }
    },
  );
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:beat");
  vi.spyOn(URL, "revokeObjectURL").mockReturnValue();
  vi.stubGlobal(
    "Worker",
    class {
      onmessage?: (event: { data: unknown }) => void;
      scope = {
        postMessage: (data: unknown) => this.onmessage?.({ data }),
        onmessage: (_event: { data: unknown }) => {},
      };
      constructor() {
        new Function("self", source)(this.scope);
        workers.add(this as unknown as Worker);
      }
      postMessage(data: unknown) {
        this.scope.onmessage({ data });
      }
      terminate() {
        workers.delete(this as unknown as Worker);
      }
    },
  );
  vi.stubGlobal("setInterval", () => 0);
}

afterEach(() => {
  // Ends the time limit, which puts the stubs back before they go.
  vi.runOnlyPendingTimers();
  // Before the real timers: a stub was put over a fake one, and gives that back.
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  workers.clear();
});

describe("drawOffScreen", () => {
  it("runs a callback once when the browser gives no frame", () => {
    drawOffScreen({ embedEnabled: true }, EMBED);
    const draw = vi.fn();
    requestAnimationFrame(draw);

    vi.advanceTimersByTime(1000);
    expect(draw).toHaveBeenCalledTimes(1);
    show();
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("leaves everything to the browser after its first frame", () => {
    drawOffScreen({ embedEnabled: true }, EMBED);
    const draw = vi.fn();
    requestAnimationFrame(draw);
    show();
    expect(draw).toHaveBeenCalledTimes(1);

    requestAnimationFrame(draw);
    vi.advanceTimersByTime(1000);
    expect(draw).toHaveBeenCalledTimes(1);
    show();
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it("stops after 30 s, and a callback that waits keeps the browser's frame", () => {
    drawOffScreen({ embedEnabled: true }, EMBED);
    const draw = vi.fn();
    vi.advanceTimersByTime(29_900);
    requestAnimationFrame(draw);

    vi.advanceTimersByTime(5000);
    expect(draw).not.toHaveBeenCalled();
    show();
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("does not run a cancelled callback", () => {
    drawOffScreen({ embedEnabled: true }, EMBED);
    const draw = vi.fn();
    cancelAnimationFrame(requestAnimationFrame(draw));

    vi.advanceTimersByTime(1000);
    show();
    expect(draw).not.toHaveBeenCalled();
  });

  it("draws a shared map that opens in a background tab, once", () => {
    vi.stubGlobal("parent", window);
    visibility = "hidden";
    drawOffScreen({ embedEnabled: false }, SHARED);
    const draw = vi.fn();
    requestAnimationFrame(draw);

    vi.advanceTimersByTime(1000);
    expect(draw).toHaveBeenCalledTimes(1);
    show();
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("leaves a shared map to the browser from the first frame, or after 30 s", () => {
    vi.stubGlobal("parent", window);
    visibility = "hidden";
    const draw = vi.fn();
    const early = vi.fn();

    drawOffScreen({ embedEnabled: true }, SHARED);
    requestAnimationFrame(early);
    show();
    expect(early).toHaveBeenCalledTimes(1);
    requestAnimationFrame(draw);
    vi.advanceTimersByTime(1000);
    expect(draw).not.toHaveBeenCalled();

    drawOffScreen({ embedEnabled: true }, SHARED);
    requestAnimationFrame(early);
    vi.advanceTimersByTime(1000);
    expect(early).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(29_000);
    requestAnimationFrame(draw);
    vi.advanceTimersByTime(5000);
    expect(draw).not.toHaveBeenCalled();
  });

  it("leaves every other page of its own tab to the browser", () => {
    vi.stubGlobal("parent", window);
    const draw = vi.fn();
    drawOffScreen({ embedEnabled: true }, SHARED);
    visibility = "hidden";
    drawOffScreen({ embedEnabled: true }, { pathname: "/", hash: "" });
    drawOffScreen({ embedEnabled: true }, EMBED);

    requestAnimationFrame(draw);
    vi.advanceTimersByTime(1000);
    expect(draw).not.toHaveBeenCalled();
    show();
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("does not draw an embed while its tab is in the background", () => {
    visibility = "hidden";
    drawOffScreen({ embedEnabled: true }, EMBED);
    const draw = vi.fn();
    requestAnimationFrame(draw);

    vi.advanceTimersByTime(1000);
    expect(draw).not.toHaveBeenCalled();
    visibility = "visible";
    vi.advanceTimersByTime(1000);
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("draws inside another page only an embed that the build allows", () => {
    const draw = vi.fn();
    drawOffScreen({ embedEnabled: false }, EMBED);
    visibility = "hidden";
    drawOffScreen({ embedEnabled: true }, SHARED);

    requestAnimationFrame(draw);
    vi.advanceTimersByTime(1000);
    expect(draw).not.toHaveBeenCalled();
    show();
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("draws a shared map in a background tab without the page's timers", () => {
    withWorkers();
    vi.stubGlobal("parent", window);
    visibility = "hidden";
    drawOffScreen({ embedEnabled: true }, SHARED);
    const draw = vi.fn();
    const cancelled = vi.fn();
    const next = vi.fn(() => {
      cancelAnimationFrame(later);
      requestAnimationFrame(draw);
    });
    requestAnimationFrame(next);
    const later = requestAnimationFrame(cancelled);

    vi.advanceTimersByTime(150);
    expect(next).toHaveBeenCalledTimes(1);
    // A callback that asks again waits: the map asks for a frame in each frame.
    expect(draw).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    show();
    expect(next).toHaveBeenCalledTimes(1);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(cancelled).not.toHaveBeenCalled();
  });

  it("ends its worker at the browser's first frame, or after 30 s", () => {
    withWorkers();
    vi.stubGlobal("parent", window);
    visibility = "hidden";
    const draw = vi.fn();

    drawOffScreen({ embedEnabled: true }, SHARED);
    expect(workers.size).toBe(1);
    requestAnimationFrame(draw);
    show();
    expect(workers.size).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(draw).toHaveBeenCalledTimes(1);

    drawOffScreen({ embedEnabled: true }, SHARED);
    expect(workers.size).toBe(1);
    vi.advanceTimersByTime(29_950);
    requestAnimationFrame(draw);
    vi.advanceTimersByTime(5000);
    expect(workers.size).toBe(0);
    expect(draw).toHaveBeenCalledTimes(1);
    show();
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it("makes no worker for an embed, the editor or a map in view", () => {
    withWorkers();
    const made = vi.spyOn(workers, "add");
    drawOffScreen({ embedEnabled: true }, EMBED);
    vi.stubGlobal("parent", window);
    drawOffScreen({ embedEnabled: true }, SHARED);
    visibility = "hidden";
    drawOffScreen({ embedEnabled: true }, { pathname: "/", hash: "" });
    expect(made).not.toHaveBeenCalled();
  });
});
