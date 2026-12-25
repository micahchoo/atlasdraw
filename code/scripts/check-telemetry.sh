#!/usr/bin/env bash
# check-telemetry.sh — Fail CI if a telemetry package appears in the app.
# Per docs/architecture/adr/0006-telemetry.md the app never calls home.
#
# Usage: bash scripts/check-telemetry.sh (it runs from code/ itself)
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

FORBIDDEN='@sentry/|firebase|mixpanel|amplitude|google-analytics|posthog'

# A moved folder must fail here, not pass as "nothing found".
test -d apps/atlas-app/src

if grep -rEn "from ['\"]?(${FORBIDDEN})" apps/atlas-app/src \
  --include="*.ts" --include="*.tsx" --include="*.js" --include="*.jsx"; then
  echo "FAIL: telemetry import(s) in the app (docs/architecture/adr/0006-telemetry.md)"
  exit 1
fi
echo "✓ No telemetry imports in apps/atlas-app/src"
