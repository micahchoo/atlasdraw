# ADR 0021: The link is the map

- **Status:** Accepted
- **Date:** 2026-12-24
- **Replaces:** ADRs 0007, 0008, 0009, 0011, 0013, 0014 and 0016 to 0020, and the Yjs threat model (the first 0010). They described the servers. `git show 90d3594:docs/architecture/adr/<file>` still has them.

## Context

Atlasdraw had two servers. One kept maps, one ran live rooms. The published site used neither, because GitHub Pages can only serve files. So the parts with the most code and the most risk had no users, and a visitor saw buttons that could not work.

Meanwhile a small map already travelled whole inside its link: 50 pins from a CSV make a link of 3,603 characters.

## Decision

Atlasdraw is a set of static files. There is no server, no account and no live room.

1. **A shared map is its link.** `/m#v2:<data>` holds the zipped `.atlasdraw` file as base64url. A browser does not send the part after `#`, so the web host never gets the map. A v1 link (JSON, compressed with LZ-String) still opens.
2. **A link is a copy.** A later edit does not change it. The Share dialog says so.
3. **The limit is 700 KiB zipped**, about 956,000 characters. Measured on 2026-12-24: Chromium opened a link of 1.9 million characters, Firefox opened 1 million and failed at 1.9 million. Safari was not tested. Over the limit, the dialog offers the file.
4. **Over 8,000 characters the dialog warns**, because some chat and mail programs cut a long link. The number comes from RFC 9110, which asks programs to take at least that much. It was not measured per program.
5. **A comment is a pin with a note.** A file with comments opens with one pin for each (`state/commentPins.ts`), so no words are lost.
6. **One build.** `BASE_PATH` says where the site is served. There are no build targets.

## Consequences

- Hosting is a copy of a folder. A backup is a file the user downloads.
- Two people cannot edit one map at the same time. They send the map back and forth.
- A link cannot be taken back or changed.
- A map lives in one browser until its owner sends it or saves it. The browser can delete its storage; "My maps" has a backup button.
- Links to a server (`/m/<token>`) and to a room (`#room:`) no longer open. No public server made any.

## If this turns out wrong

The sign is people who ask for a link that follows their edits, and who made a map first. Then add one server that stores the same bytes under a short name. Do not bring the rooms back with it.
