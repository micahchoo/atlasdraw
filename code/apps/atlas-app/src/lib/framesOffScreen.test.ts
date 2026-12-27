// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { drawOffScreen } from "./framesOffScreen";

const EMBED = { pathname: "/embed", hash: "" };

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

afterEach(() => {
  // Ends the time limit, which puts the stubs back before they go.
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

  it("waits while the tab is in the background", () => {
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

  it("is only for an embed inside another page", () => {
    const draw = vi.fn();
    drawOffScreen({ embedEnabled: true }, { pathname: "/m", hash: "" });
    drawOffScreen({ embedEnabled: false }, EMBED);
    vi.stubGlobal("parent", window);
    drawOffScreen({ embedEnabled: true }, EMBED);

    requestAnimationFrame(draw);
    vi.advanceTimersByTime(1000);
    expect(draw).not.toHaveBeenCalled();
    show();
    expect(draw).toHaveBeenCalledTimes(1);
  });
});
