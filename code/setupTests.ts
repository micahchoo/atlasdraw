import fs from "fs";

// vitest.setup.ts
import "@testing-library/jest-dom";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

import polyfill from "./packages/excalidraw/polyfill";
import { mockThrottleRAF } from "./packages/excalidraw/tests/helpers/mocks";
import { yellow } from "./packages/excalidraw/tests/helpers/colorize";
import { testPolyfills } from "./packages/excalidraw/tests/helpers/polyfills";

// This setup file runs for EVERY project from the monorepo root — including
// the @atlasdraw packages/apps that run under `environment: "node"` (see
// environmentMatchGlobs in vitest.config.mts). Everything DOM-flavored must
// sit behind this guard or node-env test collection crashes.
const hasDOM = typeof window !== "undefined";

vi.mock("@atlasdraw/common", async (importOriginal) => {
  const module = await importOriginal<typeof import("@atlasdraw/common")>();

  return {
    ...module,
    throttleRAF: mockThrottleRAF,
  };
});

require("fake-indexeddb/auto");

// mock the font fetch only, so that everything else, as font subsetting, can run inside of the (snapshot) tests
vi.mock(
  "./packages/excalidraw/fonts/ExcalidrawFontFace",
  async (importOriginal) => {
    const mod = await importOriginal<
      typeof import("./packages/excalidraw/fonts/ExcalidrawFontFace")
    >();
    const ExcalidrawFontFaceImpl = mod.ExcalidrawFontFace;

    return {
      ...mod,
      ExcalidrawFontFace: class extends ExcalidrawFontFaceImpl {
        public async fetchFont(url: URL): Promise<ArrayBuffer> {
          if (!url.toString().startsWith("file://")) {
            return super.fetchFont(url);
          }

          // read local assets directly, without running a server
          const content = await fs.promises.readFile(url);
          return content.buffer;
        }
      },
    };
  },
);

if (hasDOM) {
  // canvas mock touches `window` at import time — jsdom projects only.
  await import("vitest-canvas-mock");

  // Files share a worker, but the testing library loads once per worker. What
  // it registers at load (the unmount hook, the act() flag) is gone after the
  // first file, so each file sets it again.
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  afterEach(cleanup);

  // Engine test polyfills (ClipboardEvent/DataTransfer/node URL) and the
  // Element.prototype polyfills both assume a DOM.
  Object.assign(globalThis, testPolyfills);
  polyfill();

  // mock for pep.js not working with setPointerCapture()
  // (defined, not assigned: pep.js leaves a read-only one on Element)
  Object.defineProperty(HTMLElement.prototype, "setPointerCapture", {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(), // deprecated
      removeListener: vi.fn(), // deprecated
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

  Object.defineProperty(window, "FontFace", {
    configurable: true,
    enumerable: true,
    value: class {
      private family: string;
      private source: string;
      private descriptors: any;
      private status: string;
      private unicodeRange: string;

      constructor(family, source, descriptors) {
        this.family = family;
        this.source = source;
        this.descriptors = descriptors;
        this.status = "unloaded";
        this.unicodeRange = "U+0000-00FF";
      }

      load() {
        this.status = "loaded";
      }
    },
  });

  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: {
      load: vi.fn().mockResolvedValue([]),
      check: vi.fn().mockResolvedValue(true),
      has: vi.fn().mockResolvedValue(true),
      add: vi.fn(),
    },
  });

  Object.defineProperty(window, "EXCALIDRAW_ASSET_PATH", {
    configurable: true,
    value: `file://${__dirname}/`,
  });

  // ReactDOM is located inside index.tsx file
  // as a result, we need a place for it to render into
  const element = document.createElement("div");
  element.id = "root";
  document.body.appendChild(element);
}

const _consoleError = console.error.bind(console);
console.error = (...args) => {
  // the react's act() warning usually doesn't contain any useful stack trace
  // so we're catching the log and re-logging the message with the test name,
  // also stripping the actual component stack trace as it's not useful
  if (args[0]?.includes?.("act(")) {
    _consoleError(
      yellow(
        `<<< WARNING: test "${
          expect.getState().currentTestName
        }" does not wrap some state update in act() >>>`,
      ),
    );
  } else {
    _consoleError(...args);
  }
};
