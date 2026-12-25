# ADR 0002: License Split (AGPL/MPL/MIT)

**Status:** Accepted  
**Date:** 2026-05-03

## Context

Atlasdraw must balance two tensions:

1. **Protect against SaaS resale** — AGPL-3.0 prevents proprietary SaaS competitors from reselling the product unmodified
2. **Enable library adoption** — MIT permits closed-source embedding, maximizing developer reach and ecosystem integration

A monolithic AGPL license deters SDK adoption; monolithic MIT lets hyperscale SaaS resellers sell the product and contribute nothing back.

## Decision

Adopt a **three-tier license split** by package type:

- **AGPL-3.0** — `apps/atlas-app` (the running app)
- **MIT** — `packages/geo`, `packages/data` and the Excalidraw fork (libraries)
- **MPL-2.0** — `packages/basemap`, `packages/tools` (bridges between domains)

Each `package.json` declares `"license"` field. CI fails if omitted. Plain-English examples in `LICENSING.md` clarify rules for common scenarios (embedding, modification, SaaS).

## Consequences

### Positive

- An `<iframe>` of `/embed` puts no licence duty on the page around it
- Site operators must publish improvements (AGPL copyleft)
- Clear policy reduces legal ambiguity

### Negative / Risks

- **Confusion risk** — Developers may misunderstand which license applies to their use case
- **Dual-license enforcement** — CI requires vigilance to prevent accidental relicensing

**Mitigation:**

- `LICENSING.md` includes worked examples for common scenarios
- License field validation in PR checks
- Developer guide clarifies: an `<iframe>` in a closed-source page = permitted; a modified Atlasdraw on a public site = its source must be public

## Notes

- 2026-10-01: `scripts/check-license.sh` checks the licence fields in CI, and fails on a package it does not name.
- 2026-12-24: the servers, the CLI and the protocol package are gone (`0021-the-link-is-the-map.md`).
