# Security

Atlasdraw has no server and no accounts. What there is to protect is the maps in a user's browser.

To report a problem, use [a private security advisory](https://github.com/micahchoo/atlasdraw/security/advisories/new).

## What can attack a user, and what stops it

| Attack                                                              | What stops it                                                                                                            | Where                                                                         |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| A link or a file holds a script, a web page or a `javascript:` link | One gate checks every record from outside. It drops what it does not know, and removes elements that show live web pages | `state/documentGate.ts`, `state/recordChecks.ts`                              |
| A script runs in the page anyway                                    | A content security policy runs only the app's own scripts, and lets the page talk only to hosts named at build time      | `lib/contentSecurityPolicy.ts`                                                |
| A small file unpacks to gigabytes                                   | `read()` counts the bytes as they come out and stops at a limit                                                          | `packages/data/src/limits.ts`                                                 |
| Another site puts the editor in a frame and tricks clicks into it   | `frame-ancestors 'self'` on every page except `/embed`                                                                   | `nginx.conf`, [ADR 0012](docs/architecture/adr/0012-embed-frame-ancestors.md) |
| An exported CSV starts a formula in a spreadsheet                   | No cell starts with a formula character                                                                                  | `packages/data/src/export.ts`                                                 |

Paths without a folder are in `code/apps/atlas-app/src`.

## What nothing stops

- **Anyone with a link has the map.** The map is in the link. It cannot be taken back.
- **GitHub Pages sends no headers,** so another site can frame the published editor.
- **Sites on `micahchoo.github.io` share one origin.** A script on another project's page there could read the maps of the published site. Host Atlasdraw on its own domain if that matters.
- **The tile server sees which area a user looks at** ([ADR 0006](docs/architecture/adr/0006-telemetry.md)).

## Security fixes in the fork

Excalidraw's fixes do not arrive by themselves. [`VENDOR.md`](VENDOR.md) says how to find and port one.
