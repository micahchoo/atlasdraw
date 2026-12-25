# ADR 0021: The link is the map

- **Status:** Accepted
- **Date:** 2026-12-24
- **Replaces:** ADRs 0007, 0008, 0009, 0011, 0013, 0014 and 0016 to 0020, and the Yjs threat model (the first 0010). They described the servers. `git show 90d3594:docs/architecture/adr/<file>` still has them.

## Context

Atlasdraw had two servers. One kept maps, one ran live rooms. The published site used neither, because GitHub Pages can only serve files. So the parts with the most code and the most risk had no users, and a visitor saw buttons that could not work.

Meanwhile a small map already travelled whole inside its link: 50 pins from a CSV make a link of 3,603 characters.

## Decision

Atlasdraw is a set of static files. There is no server, no account and no live room.

1. **A shared map is its link.** `/m#v3:<data>` holds the map as one short JSON text, deflated, as base64url (`packages/data/src/link.ts`). A browser does not send the part after `#`, so the web host never gets the map. Old links open for ever: v2 (the zipped `.atlasdraw` file) and v1 (JSON, compressed with LZ-String).
2. **A link is a copy.** A later edit does not change it. The Share dialog says so.
3. **The limit is 700 KiB compressed**, about 956,000 characters. Measured on 2026-12-24: Chromium opened a link of 1.9 million characters, Firefox opened 1 million and failed at 1.9 million. Safari was not tested. Over the limit, the dialog offers the file.
4. **Over 8,000 characters the dialog warns**, because some chat and mail programs cut a long link. The number comes from RFC 9110, which asks programs to take at least that much. It was not measured per program.
5. **A comment is a pin with a note.** A file with comments opens with one pin for each (`state/commentPins.ts`), so no words are lost.
6. **One build.** `BASE_PATH` says where the site is served. There are no build targets.

## The short form (v3, 2026-12-25)

People who tried the app said that the link was a wall of letters in a chat. Most of it was not the map: zip headers, dates, ids, and fields with their usual value. The v3 form leaves these out. Element ids become list positions. Scene numbers are rounded to one pixel at zoom 22 (to 0.01 pixel for a thing drawn at zoom 20 or closer), and longitude and latitude to 7 decimals, about 1 cm.

Characters after `#`, for the same maps:

| Map                                                           | v2    | v3    |
| ------------------------------------------------------------- | ----- | ----- |
| One pin and one arrow                                         | 1,781 | 335   |
| A walk: 3 pins, 2 arrows, an ellipse, a text, a freehand line | 3,285 | 857   |
| The walk and a CSV of 50 points                               | 5,601 | 2,687 |

- The usual values in `link.ts` are part of the form. Do not change them when the editor's defaults change: old links would look different. Make a v4.
- Only the bytes differ. After `unpackLink`, a v3 map goes through the document gate like a file.
- The `.atlasdraw` file did not change. A person who needs every digit sends the file.
- The browser compresses and unpacks (`CompressionStream` with `deflate-raw`): Chrome 103, Firefox 113, Safari 16.4 or later.

## Consequences

- Hosting is a copy of a folder. A backup is a file the user downloads.
- Two people cannot edit one map at the same time. They send the map back and forth.
- A link cannot be taken back or changed.
- A map lives in one browser until its owner sends it or saves it. The browser can delete its storage; "My maps" has a backup button.
- Links to a server (`/m/<token>`) and to a room (`#room:`) no longer open. No public server made any.

## If this turns out wrong

The sign is people who ask for a link that follows their edits, and who made a map first. Then add one server that stores the same bytes under a short name. Do not bring the rooms back with it.
