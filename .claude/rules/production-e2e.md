---
paths:
  - code/apps/atlas-app/playwright.build.config.ts
  - code/apps/atlas-app/playwright.config.ts
  - code/apps/atlas-app/e2e/**
  - code/apps/atlas-app/e2e-build/**
  - code/apps/atlas-app/src/hooks/useDevHandles.ts
  - code/apps/atlas-app/vite.config.ts
  - .github/workflows/pages.yml
tags: [e2e, playwright, ci, pages]
priority: high
source: hand-written
---

# The production e2e tests what ships

`playwright.build.config.ts` builds with the variables of `pages.yml` and
serves `/atlasdraw/` with the Pages 404.html fallback
(`e2e-build/serve-pages.mjs`). If you change the Pages variables, change both.
The build has no `window.__atlasdraw__`; a smoke test says so.

- **Drive the UI, not keys, for tools.** Pressing `r` or `2` on a fresh
  page drew nothing, so `csp.spec.ts` passed its "draws" step without a
  drawing until 2026-10-01. Click the
  toolbar label (`getByTestId("toolbar-<tool>").locator("..")`) and prove a
  drawing by painted pixels on `canvas.excalidraw__canvas.static`.
- **Every smoke test fails on a console error, a failed response, a CSP
  violation, or a request to a host the page's own policy does not name.**
  The one allowed 404 is the Pages deep-link document. Do not widen
  `NOT_OURS` to make a test pass; find the request.
- **The asset worker (`public/sw.js`) is blocked in every spec but its own.**
  `page.route()` does not see what a worker asks for. In
  `asset-worker.spec.ts` a trace or `page.route()` turns the browser's cache
  off, and the worker then seems to do nothing.
- **Do not edit source while a dev e2e run is live.** The dev server
  reloads the page under the test; 4 of 87 failed that way on 2026-10-01
  and all passed on a quiet tree.
- **CI runs `e2e/` on a development build, not on the dev server**
  (`playwright.config.ts`). A test there that holds or drops a script must
  match its built name too: `ENTRY_SCRIPT` in `viewer.spec.ts`. A pattern
  that matches only `/src/` holds nothing on CI, and the test then passes
  without its claim. That build has no content security policy.

Verify: `npx playwright test --config=playwright.build.config.ts`.
