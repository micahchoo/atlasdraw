// Test files share a worker (`isolate: false`), so jsdom and React load once per
// worker and not once per file. This gives the next file what a new worker
// would: new modules, no stubs, real timers, empty storage, an empty page, and
// the browser objects below as they were.
//
// It cannot undo a direct write to `globalThis` or `window`. Use
// `vi.stubGlobal`, or put the old value back in the test file.
import { afterAll, vi } from "vitest";

// A file can ask for the node environment.
const hasDOM = typeof document !== "undefined";

// What the tests, their polyfills and the canvas mock write to.
const browserObjects: object[] = hasDOM
  ? [
      document,
      navigator,
      Element.prototype,
      HTMLElement.prototype,
      HTMLDivElement.prototype,
      HTMLCanvasElement.prototype,
      Blob.prototype,
    ]
  : [];
const originals = browserObjects.map(
  (object) =>
    new Map(
      Reflect.ownKeys(object).map((key) => [
        key,
        Object.getOwnPropertyDescriptor(object, key)!,
      ]),
    ),
);

afterAll(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  if (!hasDOM) {
    return;
  }
  browserObjects.forEach((object, index) => {
    for (const key of Reflect.ownKeys(object)) {
      const original = originals[index].get(key);
      if (original) {
        Reflect.defineProperty(object, key, original);
      } else if (!String(key).startsWith("_react")) {
        // React stays loaded, so its "I listen here" mark must stay too.
        Reflect.deleteProperty(object, key);
      }
    }
  });
  localStorage.clear();
  sessionStorage.clear();
  if ("indexedDB" in globalThis) {
    globalThis.indexedDB = new IDBFactory();
  }
  document.body.replaceChildren();
  // The engine's test hook holds the last editor and its state.
  Reflect.deleteProperty(globalThis, "h");
});
