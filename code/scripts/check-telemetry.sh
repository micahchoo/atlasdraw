#!/usr/bin/env bash
# check-telemetry.sh — Fail CI if a telemetry package appears in the app.
# Per docs/architecture/adr/0006-telemetry.md the app never calls home.
#
# Usage: bash scripts/check-telemetry.sh (it runs from code/ itself)
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

# A package name right after a quote. That is every way to import one (from,
# import "x", import("x"), require("x")) and every dependency in package.json.
FORBIDDEN="[\"'\`]@?(sentry/|firebase|mixpanel|amplitude|google-analytics|posthog)"

# A moved folder must fail here, not pass as "nothing found".
test -d apps/atlas-app/src
test -d packages

status=0
grep -rEn "$FORBIDDEN" apps packages package.json \
  --include="*.ts" --include="*.tsx" --include="*.js" --include="*.jsx" \
  --include="*.mjs" --include="*.cjs" --include="package.json" \
  --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build || status=$?

# grep: 0 found, 1 found nothing, 2 could not read.
if [ "$status" -eq 0 ]; then
  echo "FAIL: telemetry package(s) in the app (docs/architecture/adr/0006-telemetry.md)"
  exit 1
elif [ "$status" -ne 1 ]; then
  echo "FAIL: the search for telemetry packages did not finish"
  exit 1
fi
echo "✓ No telemetry packages in apps/ or packages/"
