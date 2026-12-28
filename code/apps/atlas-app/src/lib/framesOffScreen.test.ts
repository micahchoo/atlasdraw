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
});
