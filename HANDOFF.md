# Handoff (2026-12-25)

Atlasdraw is a static app with no server
(`docs/architecture/adr/0021-the-link-is-the-map.md`). A push to `main` runs CI
and then deploys <https://micahchoo.github.io/atlasdraw/>.

## Next

The freeze in `PRD.md`: five real people make and send a map before any new
feature. Ask them the three questions there.

## Known and not fixed

- Safari is not tested. WebKit does not start on the development machine.
- `yarn build:types` can keep a stale `tsbuildinfo` after `dist` is deleted.
  Delete `*.tsbuildinfo` too.
- A local e2e run uses any server that is already on port 5174. Set `E2E_PORT`.
- A real iPhone or Android phone has not been tried; touch is emulated.
- Two cities with one name look the same in the search ("London", three times):
  the place index has no country.
- Raster layers have no reprojection, no band choice and no colour ramp.
