---
paths:
  - code/**/__tests__/**
  - code/**/*.test.ts
  - code/**/*.test.tsx
tags: [tests, fixtures]
priority: normal
source: hand-written
---

# A shared test fixture changes for all its tests, or not at all

A fixture in `__tests__/fixtures/` or a `*Fixture` module (for example
`session/__tests__/sessionFixture.tsx`,
`lib/__tests__/fixtures/fakeMapLibre.ts`,
`state/__tests__/fixtures/documentWorld.ts`) serves many test files, and
the test headers that say "per test-fixtures.md" point here.

- **Never change a shared fixture to make one test pass.** Make a new
  fixture, or give the test its own mocks.
- **A change to a shared fixture is checked against every consumer.** Find
  them with a grep for the fixture's module name, and run them all.
- A test file that owns its mocks says so in its header. Keep them local;
  do not move them into a shared fixture for one more test.

Test files of the engine and of the atlas app share a worker, so jsdom and
React load once and not once per file. `code/sharedWorkerSetup.ts` gives each
file new modules, no stubs, empty storage, an empty page, and the original
`document`, `navigator` and element prototypes. It cannot undo a direct write
to `window` or `globalThis`:

- **Use `vi.stubGlobal`**, not `globalThis.X = …`. If you must write directly,
  put the old value back in `afterAll`.
- **A package that sets itself up at load does so once per worker.** If each
  file needs that setup, name the package in `server.deps.inline` of the
  vitest config, as the canvas mock is.
- A test that fails in the full run and passes alone has such a leak before
  it. Run the two files together with `VITEST_MAX_WORKERS=1` to find it.

Verify a fixture change with `cd code && npx vitest run` over every file that
imports the fixture.
