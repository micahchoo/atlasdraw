# Handoff (2026-12-25)

Atlasdraw is a static app with no server
(`docs/architecture/adr/0021-the-link-is-the-map.md`). A push to `main` runs CI
and then deploys <https://micahchoo.github.io/atlasdraw/>.

## Next

1. Drag on the empty map moves it; Shift and drag selects.
2. A new pin opens its text box at once. Pin and line in the phone toolbar.
3. Then the freeze in `PRD.md`: five real people before any new feature.

## Known and not fixed

- Safari is not tested. WebKit does not start on the development machine.
- `yarn build:types` can keep a stale `tsbuildinfo` after `dist` is deleted.
  Delete `*.tsbuildinfo` too.
- A local e2e run uses any server that is already on port 5174. Set `E2E_PORT`.
- Raster layers have no reprojection, no band choice and no colour ramp.
