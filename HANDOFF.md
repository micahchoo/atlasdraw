# Handoff (2026-12-25)

Atlasdraw is a static app with no server
(`docs/architecture/adr/0021-the-link-is-the-map.md`). A push to `main` runs CI,
unless a pull request already tested the same files, and then deploys <https://micahchoo.github.io/atlasdraw/>.

## Next

The freeze in `PRD.md`: five real people make and send a map before any new
feature. Ask them the three questions there.

## Known and not fixed

- Safari is not tested. WebKit does not start on the development machine.
- `yarn build:types` can keep a stale `tsbuildinfo` after `dist` is deleted.
  Delete `*.tsbuildinfo` too.
- A local e2e run uses any server that is already on port 5174. Set `E2E_PORT`.
- A real iPhone or Android phone has not been tried; touch is emulated.
- The place index has no country, so a smaller city with a shared name says
  "near" a larger one.
- An arrow can cross a pin's title: the map does not know where drawn lines are.
- Titles of pins in a dense crowd are drawn over each other. None is dropped.
- Line width is a distance on the map, so a line gets thick when you zoom in.
- Print is tested in Chromium only, without a real printer.
- The format cards in the Export window cannot be reached with the keyboard.
- The console of a shared map with data shows one error: the key asks for a
  layer before the map has it. Nothing is lost.
- The fork can still draw a dark theme, which nothing turns on.
- Raster layers have no reprojection, no band choice and no colour ramp.
