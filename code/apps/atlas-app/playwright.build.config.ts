import { defineConfig } from "@playwright/test";

/**
 * The e2e suite for what ships: the production build, made as
 * .github/workflows/pages.yml makes it, served at /atlasdraw/ by
 * e2e-build/serve-pages.mjs with the 404.html fallback GitHub Pages uses for
 * deep links. e2e-build/ drives the app through its UI only; a production
 * build has no development hook (window.__atlasdraw__).
 *
 *   E2E_BUILD_PORT=5316 npx playwright test --config=playwright.build.config.ts
 *
 * E2E_BUILD_URL runs the same specs against a server you started, such as
 * the nginx image or the live site; then nothing is built here.
 */
const PORT = Number(process.env.E2E_BUILD_PORT ?? 5316);
const BASE_PATH = "/atlasdraw/";
const URL = process.env.E2E_BUILD_URL ?? `http://localhost:${PORT}${BASE_PATH}`;

export default defineConfig({
  testDir: "./e2e-build",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // Each test has its own browser context, and the server only serves files.
  fullyParallel: true,
  workers: 3,
  // One retry on CI, so one slow boot does not fail the build (and block
  // the Pages deploy); the trace of the failed try is kept.
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["github"]] : [["list"]],
  use: {
    baseURL: URL,
    headless: true,
    viewport: { width: 1280, height: 800 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // page.route() does not see what the asset worker (public/sw.js) asks
    // for. Only its own spec allows it.
    serviceWorkers: "block",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: process.env.E2E_BUILD_URL
    ? undefined
    : {
        // The manifest is one more file in dist/; no other file changes. CI
        // reads the boot size from this build (scripts/check-boot-size.ts).
        command: `yarn workspace @atlasdraw/atlas-app build --manifest && node e2e-build/serve-pages.mjs dist ${PORT}`,
        env: { BASE_PATH },
        url: URL,
        timeout: 300_000,
        reuseExistingServer: false,
        stdout: "ignore",
        stderr: "pipe",
      },
});
