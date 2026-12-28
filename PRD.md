# What Atlasdraw is for

_Rewritten 2026-12-24. The first version (2026-05) described a rival to Felt with teams, rooms and a hosted service. `git log -- PRD.md` has it._

## The person

Someone who explains a place to someone else. "Meet at this gate, not that one." "These are the four sites, and this road floods." They know nothing about GIS, they have five minutes, and the other person will look on a phone.

## The job

1. Find the place.
2. Draw and write on it.
3. Send it.
4. The other person opens it and understands, with no account and no app.

If a change does not make one of these four steps faster or clearer, it waits.

## What we promise

- It works before you read anything.
- What you draw stays where you drew it.
- Your map is yours: a link or a file, and no server that has a copy.
- It costs nothing to run, so it does not have to be sold.

## What we do not build

- **Live editing together, accounts, a server.** [ADR 0021](docs/architecture/adr/0021-the-link-is-the-map.md) says why, and what would change our mind.
- **A GIS.** Import and styling exist so a list of places can be on the map. Analysis belongs in QGIS.
- **New drawing tools.** The fork does not grow.

## Next

No new features until five people we do not know have each made a map and sent it. We do not count users ([ADR 0006](docs/architecture/adr/0006-telemetry.md)), so this means five conversations. Ask each one:

1. What did you try to show, and to whom?
2. Where did you stop or go back?
3. Did the other person understand it?

Fix what stops two of them. Then decide what is next.

## Known gaps

- Safari has not been tested, for long links or for anything else.
- If the browser itself crashes, the last second of drawing (up to five seconds of quick edits) can be lost. Closing or reloading the tab keeps the last edit in Chromium and Firefox, but not when the browser's storage is full (the page says so and asks before it closes), not always when a photo or a very large data layer was added or changed in the last second (or in up to five seconds of quick edits), not always when the map has photos or a very large data layer and a second tab saved it since, not always when the map has a very large data layer and a save was under way as the page closed, not when a second tab takes the map over and saves it later, and not when another tab deleted the map.
- A kept edit is saved on the next visit. If another tab is stuck while it saves such edits, the map opens after eight seconds without the edit. The edit comes back on a visit after the stuck tab is closed, but not if the map was changed and saved before that.
- A link cannot be shortened, taken back or changed.
