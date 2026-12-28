// SPDX-License-Identifier: AGPL-3.0-only
// The boot-size gate. Run after `vite build --manifest`:
//
//   node --experimental-strip-types scripts/check-boot-size.ts [dist]
//
// For each route it sums the gzip size (level 9, as the precompress plugin
// writes it) of the files the route loads before its map paints, and exits 1
// when a route is over its budget. src/lib/bootPayload.ts decides which files
// count.
//
// The import worker has a budget too: every import downloads it, and one
// static import of a parser library puts that library back in it.
//
// It also fails when a chunk imports the page entry: see
// chunksThatImportTheEntry.
//
// BUDGETS is the measured size plus a margin, not the product target. The
// targets are from the first PRD: the editor under 800 KB gzip, the embed about
// 120 KB. Lower a budget when a split lands; never raise one to make a red
// build green without saying why in the commit.

import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

import {
  checkBudgets,
  chunksThatImportTheEntry,
  routePayload,
} from "../src/lib/bootPayload.ts";

import type { Manifest } from "../src/lib/bootPayload.ts";

// Route name -> the chunk name of its root (App.tsx's lazy imports).
const ROUTES: Record<string, string> = {
  editor: "MapEditor",
  viewer: "EmbedView",
};

const KB = 1024;
// Measured 2026-10-01 with maplibre-gl 6.11 (the upgrade costs ~49 KB:
// v6 ships a main and a shared module where v4 shipped one file):
// editor 1009 KB, viewer 920 KB.
// Lowered 2026-12-25: the rooms and their Yjs are gone. Editor 971 KB,
// viewer 900 KB.
// Raised 2026-12-25: the gate now counts MapLibre's worker, 142 KB that it
// did not see before. In the same change the worker stopped carrying its own
// copy of the shared module, so the download fell by 123 KB: editor 1124 KB
// to 1001 KB, viewer 1057 KB to 934 KB.
// Lowered 2026-12-25: the CJK font table loads after the boot, not in it.
// Editor 1001 KB to 958 KB, viewer 934 KB to 891 KB.
// Lowered 2026-12-25: pako loads when a dropped image holds a scene, not at
// boot. It is 14 KB, so each margin is smaller than that: editor 944 KB,
// viewer 877 KB.
// Lowered 2026-12-25: the fork's welcome screen, logo, command palette and
// collaboration button are gone. No route showed them. Editor 944 KB to
// 923 KB, viewer 877 KB to 855 KB. The margins stay under pako's 14 KB.
// Lowered 2026-12-25: small font files are no longer inlined in the script.
// Editor 923 KB to 910 KB, viewer 855 KB to 843 KB.
// Lowered 2026-12-25: the viewer draws without the editor (ReadOnlyScene).
// Viewer 843 KB to 624 KB. The editor is now two chunks and those compress a
// little worse: 910 KB to 918 KB, under the same budget.
// Lowered 2026-12-25: the viewer has no zip library (30 KB) and none of the
// editor's icons (15 KB). Viewer 625 KB to 579 KB. The margin is smaller than
// either part, so one that comes back fails.
// Lowered 2026-12-26: the editor drops the icons that nothing shows (4.6 KB),
// a debug class and the text of features that are gone. Editor 921 KB to
// 914 KB, viewer 579 KB to 578 KB. The editor's margin is smaller than the
// icons, so they fail if they come back.
// Lowered 2026-12-27: the schemas are zod/mini, not zod (17 KB in both).
// Editor 916 KB to 899 KB, viewer 579 KB to 562 KB. The margins are about
// 5 KB, so zod fails if it comes back.
// Lowered 2026-12-27: the viewer has no arrow editor, history or selection code
// (31 KB), and both routes have one copy of MapLibre's style validator (29 KB).
// Editor 903 KB to 874 KB, viewer 567 KB to 506 KB. One import of the editing
// code costs about 20 KB, so either part fails if it comes back.
const BUDGETS: Record<string, number> = {
  editor: 879 * KB,
  viewer: 512 * KB,
  // Measured 2026-12-25: 17 KB. With every parser inside it was 132 KB.
  "import worker": 25 * KB,
};

const dist = resolve(process.argv[2] ?? "dist");
const manifest = JSON.parse(
  readFileSync(join(dist, ".vite", "manifest.json"), "utf8"),
) as Manifest;

const gzipped = (file: string): number =>
  gzipSync(readFileSync(join(dist, file)), { level: 9 }).byteLength;

const sizes: Record<string, number> = {};
for (const [route, key] of Object.entries(ROUTES)) {
  const files = routePayload(manifest, key);
  sizes[route] = files.reduce((sum, f) => sum + gzipped(f), 0);
  console.log(`${route}:`);
  for (const f of files) {
    console.log(`  ${(gzipped(f) / KB).toFixed(1).padStart(8)} KB  ${f}`);
  }
}

// The manifest does not list workers, so find the file by its name.
const workers = readdirSync(join(dist, "assets")).filter((f) =>
  /^import\.worker-.*\.js$/.test(f),
);
if (workers.length !== 1) {
  throw new Error(
    `The build has ${workers.length} import workers; expected 1.`,
  );
}
sizes["import worker"] = gzipped(join("assets", workers[0]));

const rows = checkBudgets(sizes, BUDGETS);
console.log("");
for (const r of rows) {
  const budget =
    r.budget === undefined ? "none" : `${(r.budget / KB).toFixed(0)} KB`;
  console.log(
    `${r.pass ? "PASS" : "FAIL"}  ${r.route.padEnd(13)} ${(
      r.bytes / KB
    ).toFixed(1)} KB gzip  (budget ${budget})`,
  );
}
if (rows.some((r) => !r.pass)) {
  console.error("\nA size is over its budget.");
  process.exit(1);
}

const renamed = chunksThatImportTheEntry(manifest);
if (renamed.length > 0) {
  console.error(
    `\n${renamed.length} chunks import the page entry, so each deploy renames ` +
      `them (stableChunks in vite.config.ts):\n  ${renamed.join("\n  ")}`,
  );
  process.exit(1);
}
