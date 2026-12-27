import path from "path";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@atlasdraw\/common$/,
        replacement: path.resolve(__dirname, "./packages/common/src/index.ts"),
      },
      {
        find: /^@atlasdraw\/common\/(.*?)/,
        replacement: path.resolve(__dirname, "./packages/common/src/$1"),
      },
      {
        find: /^@atlasdraw\/element$/,
        replacement: path.resolve(__dirname, "./packages/element/src/index.ts"),
      },
      {
        find: /^@atlasdraw\/element\/(.*?)/,
        replacement: path.resolve(__dirname, "./packages/element/src/$1"),
      },
      {
        find: /^@atlasdraw\/excalidraw$/,
        replacement: path.resolve(__dirname, "./packages/excalidraw/index.tsx"),
      },
      {
        find: /^@atlasdraw\/excalidraw\/(.*?)/,
        replacement: path.resolve(__dirname, "./packages/excalidraw/$1"),
      },
      {
        find: /^@atlasdraw\/math$/,
        replacement: path.resolve(__dirname, "./packages/math/src/index.ts"),
      },
      {
        find: /^@atlasdraw\/math\/(.*?)/,
        replacement: path.resolve(__dirname, "./packages/math/src/$1"),
      },
      {
        find: /^@atlasdraw\/utils$/,
        replacement: path.resolve(__dirname, "./packages/utils/src/index.ts"),
      },
      {
        find: /^@atlasdraw\/utils\/(.*?)/,
        replacement: path.resolve(__dirname, "./packages/utils/src/$1"),
      },
    ],
  },
  //@ts-ignore
  test: {
    // Each package runs under its own vitest.config.ts (environment, setup
    // files, aliases). The fork's packages share this file: its jsdom and
    // setupTests replace the global Blob and URL, which breaks the zip round
    // trips and the maplibre import of the others.
    //
    // bench/ is NOT here: it is timing work, not a test, and runs on its own
    // (`yarn workspace @atlasdraw/bench bench`, and the A/B gate `ab`;
    // bench/README.md).
    projects: [
      {
        extends: true,
        test: {
          name: "engine",
          // Files share a worker; sharedWorkerSetup.ts keeps them apart.
          isolate: false,
          // The canvas mock sets itself up at load. Inlined, it loads for each
          // file, like our own modules.
          server: { deps: { inline: [/vitest-canvas-mock/] } },
          include: [
            "packages/excalidraw/**/*.test.{ts,tsx}",
            "packages/element/**/*.test.{ts,tsx}",
            "packages/common/**/*.test.{ts,tsx}",
            "packages/math/**/*.test.{ts,tsx}",
            "packages/utils/**/*.test.{ts,tsx}",
          ],
        },
      },
      "apps/atlas-app/vitest.config.ts",
      "packages/data/vitest.config.ts",
      "packages/geo/vitest.config.ts",
      "packages/tools/vitest.config.ts",
      "packages/basemap/vitest.config.ts",
    ],
    // Since hooks are running in stack in v2, which means all hooks run serially whereas
    // we need to run them in parallel
    sequence: {
      hooks: "parallel",
    },
    setupFiles: ["./sharedWorkerSetup.ts", "./setupTests.ts"],
    globals: true,
    environment: "jsdom",
    // Playwright suites — driven by `playwright test`, never by vitest.
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "apps/atlas-app/e2e/**",
      "tests/e2e/**",
    ],
    coverage: {
      reporter: ["text", "json-summary", "json", "html", "lcovonly"],
      // Since v2, it ignores empty lines by default and we need to disable it as it affects the coverage
      // Additionally the thresholds also needs to be updated slightly as a result of this change
      ignoreEmptyLines: false,
      thresholds: {
        lines: 60,
        branches: 70,
        functions: 63,
        statements: 60,
      },
    },
  },
});
