# scripts/

CI and developer scripts for Atlasdraw. Run them from `code/`; the two shell checks also change to `code/` themselves.

## check-license.sh

Validates that every workspace `package.json` declares the correct `"license"` field per ADR 0002 (license split). CI runs it.

Expected values:

- The root and `apps/atlas-app`: `AGPL-3.0-only`
- `packages/geo`, `packages/data`, the five fork packages: `MIT`
- `packages/basemap`, `packages/tools`: `MPL-2.0`

A package under `apps/` or `packages/` that the script's map does not name fails the check, so a new package cannot pass unchecked.

Exits 1 and prints `FAIL: <path> license=<actual> expected=<expected>` on any mismatch.

## check-telemetry.sh

Fails if the source or a `package.json` in `apps/` or `packages/`, or the root `package.json`, names a telemetry package in quotes (`sentry/`, `firebase`, `mixpanel`, `amplitude`, `google-analytics`, `posthog`, each also as an `@` scope), per `docs/architecture/adr/0006-telemetry.md`. The app never calls home.

## When CI runs these

The `check` job of `.github/workflows/ci.yml` runs `check-license.sh`, `check-telemetry.sh` and `find-unfalsifiable-tests.mjs` (through `yarn test:falsifiable`) on every pull request, and on a push to `main` unless a pull request already tested the same files (`.github/workflows/main.yml`).
