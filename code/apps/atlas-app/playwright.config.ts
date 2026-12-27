import { defineConfig } from "@playwright/test";

// E2E_PORT lets a run sit beside other checkouts' dev servers. When it is set,
// the run always starts its own server on exactly that port (--strictPort), so
// it can never attach to, or fall through to, another tree's server.
const PORT = Number(process.env.E2E_PORT ?? 5174);
const BASE_URL = `http://localhost:${PORT}`;

// On CI the tests drive a bundled development build: the dev server sends each
// module as its own request, about 900 for one editor boot; a build, a few
// dozen. NODE_ENV keeps import.meta.env.DEV true, so window.__atlasdraw__ is
// there. The build replaces dist/. `CI=true yarn e2e` runs it here; without CI
// the dev server stays, because it needs no build and serves an edit at once.
const SERVE = process.env.CI
  ? `yarn build --mode development && node e2e-build/serve-pages.mjs dist ${PORT} /`
  : `yarn workspace @atlasdraw/atlas-app dev --port ${PORT} --strictPort`;

/**
 * Playwright config for atlas-app E2E tests.
 *
 * Three browser projects per Wave 4 Task 17 cross-browser hardening:
 *   chromium — primary; reference behaviour for sub-pixel pan/zoom math.
 *   firefox  — wheel deltaMode differs (LINE-mode default vs Chromium PIXEL);
 *              useMapWheelRouter normalises this, but the gate proves it.
 *   webkit   — Safari proxy; pointer-events propagation through nested layers
 *              has historic quirks (touch-action may need to be set explicitly).
 *
 * Tests run at once, also those of one file (fullyParallel), against one
 * server. The server only serves files, and each test has its own browser
 * context, so no test sees another's storage. fullyParallel also lets --shard
 * split a file; .github/workflows/ci.yml sets how many tests each shard runs.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: true,
  // Three on CI: with two, the slowest shard took a minute or more longer. The
  // cost is that a test which must beat a timer needs its retry more often.
  workers: process.env.CI ? 3 : 2,
  // One retry on CI: one slow boot must not fail CI and so block the Pages
  // deploy. The failed try keeps its trace and video.
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    headless: true,
    viewport: { width: 1280, height: 800 },
    // No test talks to another host: a request to one fails at once, unless
    // the test answers it (page.route). The map then draws the bundled tiles.
    proxy: { server: "http://127.0.0.1:9", bypass: "localhost,127.0.0.1" },
    video: "retain-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { browserName: "chromium" },
    },
    {
      name: "firefox",
      use: { browserName: "firefox" },
    },
    {
      name: "webkit",
      use: { browserName: "webkit" },
    },
  ],
  webServer: [
    {
      // No `--cwd`: playwright runs this from the config file's own
      // directory, so yarn walks up to whichever workspace root actually
      // contains this config. Naming one checkout absolutely made an e2e run
      // from a git worktree start the OTHER tree's dev server.
      command: SERVE,
      env: process.env.CI ? { NODE_ENV: "development" } : {},
      url: BASE_URL,
      timeout: 180_000,
      reuseExistingServer: !process.env.CI && !process.env.E2E_PORT,
      stdout: "ignore",
      stderr: "pipe",
    },
  ],
});
