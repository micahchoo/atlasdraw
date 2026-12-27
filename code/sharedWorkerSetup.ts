// Test files share a worker (`isolate: false`), so jsdom, React and the canvas
// mock load once per worker and not once per file. This gives the next file
// what a new worker would: new modules, no stubs, empty storage, an empty page.
//
// It cannot undo a direct write to a browser object
// (`navigator.clipboard = …`, `HTMLElement.prototype.x = …`). Use
// `vi.stubGlobal` or `vi.spyOn`, or put the old value back in the test file.
import { afterAll, vi } from "vitest";

afterAll(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  // A file can ask for the node environment.
  if (typeof document !== "undefined") {
    localStorage.clear();
    sessionStorage.clear();
    document.body.replaceChildren();
  }
});
