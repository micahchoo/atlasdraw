import { execSync } from "child_process";
import path from "path";
import fs from "fs";
import zlib from "zlib";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import type { IndexHtmlTransformContext, ResolvedConfig, Rollup } from "vite";

import { appModulesLoadedBy } from "./src/lib/bootPayload";
import {
  contentSecurityPolicy,
  inlineScripts,
  withPolicyMeta,
} from "./src/lib/contentSecurityPolicy";
import { earlyBasemapScript } from "./src/lib/earlyBasemapScript";
import { styleSpecModule } from "./src/lib/maplibreStyleSpec";
import { preloadRouteCodeScript } from "./src/lib/preloadRouteCodeScript";

// AboutDialog (T14) needs version + build hash. Read from atlas-app's
// package.json and a short git rev at config time (buildHashPlugin puts the
// hash in the page); fall back to "unknown" if either fails (CI without git
// history, fresh clones, etc.).
const APP_VERSION = ((): string => {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "package.json"), "utf8"),
    ) as { version?: string };
    return pkg.version ?? "unknown";
  } catch {
    return "unknown";
  }
})();
const GIT_HASH = ((): string => {
  try {
    return execSync("git rev-parse --short HEAD", {
      cwd: __dirname,
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
  } catch {
    return "unknown";
  }
})();

// atlasdraw-4607 — without this, Vite's SPA fallback returns 200 + index.html
// for missing `/data/*.pmtiles` paths, and MapLibre/pmtiles then fails with
// "Wrong magic number for PMTiles archive". Surface the missing file as a
// real 404 so config errors are obvious instead of cryptic.
const pmtilesNotFoundPlugin = {
  name: "atlasdraw-pmtiles-404",
  configureServer(server: { middlewares: { use: (fn: unknown) => void } }) {
    (
      server.middlewares.use as (
        fn: (
          req: { url?: string },
          res: {
            statusCode: number;
            setHeader: (k: string, v: string) => void;
            end: (body: string) => void;
          },
          next: () => void,
        ) => void,
      ) => void
    )((req, res, next) => {
      if (req.url && /^\/data\/.+\.pmtiles(\?.*)?$/.test(req.url)) {
        const filename = req.url.replace(/\?.*$/, "").slice("/data/".length);
        const fullPath = path.resolve(__dirname, "public", "data", filename);
        if (!fs.existsSync(fullPath)) {
          res.statusCode = 404;
          res.setHeader("Content-Type", "text/plain");
          res.end(
            `PMTiles archive not found: ${req.url}\n` +
              `Set VITE_PMTILES_PATH in code/apps/atlas-app/.env.local or ` +
              `place the archive at apps/atlas-app/public/data/${filename}.`,
          );
          return;
        }
      }
      next();
    });
  },
};

// The path the site is served under: `/`, or `/<repo>/` on GitHub Pages.
const BASE = process.env.BASE_PATH ?? "/";

// Local-only archives (e.g. india.pmtiles ~4.9 GB) live in `public/data/`
// for dev convenience but must NOT ship in production builds. Vite's own
// `copyPublicDir` is all-or-nothing — it used to copy the 4.9 GB archive
// into `dist/` only for a prune pass to delete it again (~9 s per local
// build). So the blanket copy is disabled (`build.copyPublicDir: false`
// below) and this plugin places `public/` into `dist/` itself, skipping
// `data/` entries that are not allowlisted.
//
// Everything in this allowlist is a runtime-fetched production asset. The
// build fails when one is missing: place search shipped broken twice, once
// pruned here and once never committed.
const ALLOWED_DATA_FILES = new Set<string>([
  "world-low-zoom.pmtiles",
  "places-index.json",
]);
const copyPublicAssetsPlugin = {
  name: "atlasdraw-copy-public-assets",
  apply: "build" as const,
  closeBundle() {
    const publicDir = path.resolve(__dirname, "public");
    const distDir = path.resolve(__dirname, "dist");
    if (!fs.existsSync(publicDir)) {
      return;
    }
    const copyTree = (src: string, dest: string, isDataDir: boolean): void => {
      for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        const from = path.join(src, entry.name);
        const to = path.join(dest, entry.name);
        if (entry.isDirectory()) {
          // Only the top-level `public/data/` is the filtered archive dir.
          copyTree(
            from,
            to,
            isDataDir || (src === publicDir && entry.name === "data"),
          );
          continue;
        }
        if (isDataDir && !ALLOWED_DATA_FILES.has(entry.name)) {
          // eslint-disable-next-line no-console
          console.log(`[atlasdraw] skipped data/${entry.name} (local-only)`);
          continue;
        }
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
      }
    };
    copyTree(publicDir, distDir, false);
    for (const name of ALLOWED_DATA_FILES) {
      if (!fs.existsSync(path.join(distDir, "data", name))) {
        throw new Error(`public/data/${name} is missing from the build`);
      }
    }
  },
};

// Rank 1 of docs/performance/boot-payload-audit.md. The nginx runtime stage
// serves these siblings with `gzip_static on`.
//
// gzip only, deliberately. Brotli-11 would save a further ~270 KB on the
// entry chunk, but nothing in this repo can serve a `.br`: nginx:alpine has
// no ngx_brotli, and GitHub Pages compresses on its own and ignores siblings.
//
// Runs in closeBundle AFTER copyPublicAssetsPlugin, so it also catches
// places-index.json. Binary archives never match EXTENSIONS, which is what
// keeps `.pmtiles` uncompressed and therefore still range-requestable.
const PRECOMPRESS_EXTENSIONS = new Set([
  ".js",
  ".css",
  ".html",
  ".svg",
  ".json",
]);
const PRECOMPRESS_MIN_BYTES = 1024;
const precompressPlugin = {
  name: "atlasdraw-precompress",
  apply: "build" as const,
  closeBundle() {
    const distDir = path.resolve(__dirname, "dist");
    if (!fs.existsSync(distDir)) {
      return;
    }
    let files = 0;
    let raw = 0;
    let gz = 0;
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
          continue;
        }
        if (!PRECOMPRESS_EXTENSIONS.has(path.extname(entry.name))) {
          continue;
        }
        const source = fs.readFileSync(full);
        if (source.byteLength < PRECOMPRESS_MIN_BYTES) {
          continue;
        }
        const compressed = zlib.gzipSync(source, { level: 9 });
        // A sibling bigger than the original would make gzip_static a
        // pessimization for that file. Already-compressed payloads hit this.
        if (compressed.byteLength >= source.byteLength) {
          continue;
        }
        fs.writeFileSync(`${full}.gz`, compressed);
        files += 1;
        raw += source.byteLength;
        gz += compressed.byteLength;
      }
    };
    walk(distDir);
    const mb = (n: number): string => (n / 1048576).toFixed(1);
    // eslint-disable-next-line no-console
    console.log(
      `[atlasdraw] precompressed ${String(files)} files: ` +
        `${mb(raw)} MB -> ${mb(gz)} MB gzip`,
    );
  },
};

// GitHub Pages answers `/atlasdraw/m` with m.html and status 200, and a path
// with no file with 404.html and status 404. A copy of index.html in each
// boots the app; routes.ts then reads the path. The shared pages have files of
// their own because a chat app takes a link that answers 404 for a dead one.
const routePagesPlugin = {
  name: "atlasdraw-route-pages",
  apply: "build" as const,
  // Not closeBundle: that also runs after a failed build, and an error here
  // would hide the one that broke it.
  writeBundle({ dir }: { dir?: string }) {
    const dist = dir ?? path.resolve(__dirname, "dist");
    for (const page of ["m", "embed", "404"]) {
      fs.copyFileSync(
        path.join(dist, "index.html"),
        path.join(dist, `${page}.html`),
      );
    }
  },
};

// The commit hash that AboutDialog shows, as `<meta name="build">`. In a script
// it would give that script, and so each chunk that imports it, a new name in
// every deploy, and a returning visitor would download them all again.
const buildHashPlugin = {
  name: "atlasdraw-build-hash",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: { name: "build", content: GIT_HASH },
      injectTo: "head" as const,
    },
  ],
};

// The script that asks for a shared map's streets and shows its title before
// the entry script is here, in place of the comment in index.html. The dev
// server has it too. It comes before cspPlugin, which allows each inline script
// by its hash. In a build the tile request waits for the last big chunk of the
// viewer, MapLibre's shared module: preloadRoutesPlugin asks for it after the
// other big ones.
const MAPLIBRE_SHARED = "maplibre-gl-shared";
const EARLY_BASEMAP_MARK = /<!-- early-basemap:[\s\S]*?-->/;
const earlyBasemapPlugin = (() => {
  let config: ResolvedConfig;
  return {
    name: "atlasdraw-early-basemap",
    configResolved(resolved: ResolvedConfig) {
      config = resolved;
    },
    transformIndexHtml: {
      order: "post" as const,
      async handler(html: string, { bundle }: IndexHtmlTransformContext) {
        if (!EARLY_BASEMAP_MARK.test(html)) {
          throw new Error("index.html has no early-basemap comment");
        }
        const last = Object.values(bundle ?? {}).filter(
          (c) => c.type === "chunk" && c.name === MAPLIBRE_SHARED,
        );
        if (bundle && last.length !== 1) {
          throw new Error(
            `Expected 1 ${MAPLIBRE_SHARED} chunk, got ${last.length}`,
          );
        }
        const script = await earlyBasemapScript({
          env: config.env,
          base: config.base,
          target: config.build.target || undefined,
          lastCode: last[0] && path.posix.basename(last[0].fileName),
        });
        return html.replace(EARLY_BASEMAP_MARK, () =>
          script ? `<script>${script}</script>` : "",
        );
      },
    },
  };
})();

// The page's content security policy, as a <meta> element in index.html,
// made from the build's own configuration and the basemap styles it ships.
// See src/lib/contentSecurityPolicy.ts. Build only: the dev server needs
// inline scripts and eval for hot reload. A development build stands in for
// the dev server in the e2e on CI, so it has no policy either;
// playwright.build.config.ts tests the policy.
const cspPlugin = (() => {
  let env: Record<string, string | undefined> = {};
  return {
    name: "atlasdraw-csp",
    apply: (_: unknown, env: { command: string; mode: string }) =>
      env.command === "build" && env.mode !== "development",
    configResolved(config: { env: Record<string, string | undefined> }) {
      env = { ...config.env, ...process.env };
    },
    transformIndexHtml: {
      order: "post" as const,
      handler(html: string) {
        const stylesDir = path.resolve(
          __dirname,
          "../../packages/basemap/src/styles",
        );
        const styles = fs
          .readdirSync(stylesDir)
          .filter((f) => f.endsWith(".json"))
          .map((f) =>
            JSON.parse(fs.readFileSync(path.join(stylesDir, f), "utf8")),
          );
        const policy = contentSecurityPolicy({
          env,
          styles,
          scripts: inlineScripts(html),
        });
        return withPolicyMeta(html, policy);
      },
    },
  };
})();

// The browser would find the code of a route only after the entry has loaded and
// run, about 780 KB gzip for the editor. Name it in the page. Vite itself names
// the chunks that the entry imports.
//
// - The three chunks that both route roots import, about 240 KB gzip, are tags.
// - An inline script names the rest for the route that the URL opens: a reader
//   of a shared map never needs the editor. It comes before cspPlugin, which
//   allows each inline script by its hash.
//
// Not MapLibre's worker or the default map style, which the map asks for later:
// with them in the page, WebKit showed the streets up to 1.6 s later on a slow
// line. Rollup picks the chunks' names, so read them from the bundle.
const preloadRoutesPlugin = (() => {
  let config: ResolvedConfig;
  return {
    name: "atlasdraw-preload-routes",
    apply: "build" as const,
    // Not BASE: Vite adds the slash that BASE_PATH=/maps lacks.
    configResolved(resolved: ResolvedConfig) {
      config = resolved;
    },
    transformIndexHtml: {
      order: "post" as const,
      async handler(html: string, { bundle }: IndexHtmlTransformContext) {
        const chunks = Object.values(bundle ?? {}).filter(
          (c) => c.type === "chunk",
        );
        const [editor, viewer] = ["MapEditor", "EmbedView"].map((name) => {
          const roots = chunks.filter(
            (c) => c.isDynamicEntry && c.name === name,
          );
          if (roots.length !== 1) {
            throw new Error(
              `Expected 1 route root ${name}, got ${roots.length}`,
            );
          }
          return roots[0];
        });
        const filesOf = (of: Rollup.OutputChunk[]) =>
          of
            .flatMap((c) => [
              ...(c.viteMetadata?.importedCss ?? []),
              c.fileName,
            ])
            .filter((file) => !html.includes(file));
        const shared = filesOf(
          chunks.filter(
            (c) =>
              !c.isEntry &&
              editor.imports.includes(c.fileName) &&
              viewer.imports.includes(c.fileName),
          ),
        );
        if (shared.length === 0) {
          throw new Error("The route roots share no chunk to preload");
        }
        // The root and what it imports statically, without what has a tag.
        const ownCode = (root: Rollup.OutputChunk) => {
          const all = new Set([root]);
          // A Set also visits what is added while it is walked.
          for (const chunk of all) {
            chunks
              .filter((c) => chunk.imports.includes(c.fileName))
              .forEach((c) => all.add(c));
          }
          return filesOf([...all])
            .filter((file) => !shared.includes(file))
            .map((file) => config.base + file);
        };
        const script = await preloadRouteCodeScript({
          env: config.env,
          base: config.base,
          target: config.build.target || undefined,
          code: { editor: ownCode(editor), viewer: ownCode(viewer) },
        });
        return [
          ...shared.map((file) => ({
            tag: "link",
            attrs: {
              ...(file.endsWith(".css")
                ? { rel: "preload", as: "style" }
                : { rel: "modulepreload" }),
              href: config.base + file,
              crossorigin: true,
            },
            injectTo: "head" as const,
          })),
          // Last: it waits for the style sheets before it, and the browser
          // then finds the tags after it late.
          { tag: "script", children: script, injectTo: "head" as const },
        ];
      },
    },
  };
})();

// Vite bundles a `?worker&url` import as a build of its own, so MapLibre's
// 500 KB shared module shipped twice: once for the page, once in the worker.
// This makes the worker a chunk of the page's build, and both import one
// shared chunk. Build only: the dev server bundles nothing, and there Vite's
// own `?worker&url` answers. The boot-size gate fails if this stops matching.
const MAPLIBRE_WORKER = "maplibre-gl/dist/maplibre-gl-worker.mjs";
const MAPLIBRE_WORKER_URL = "\0atlasdraw:maplibre-worker-url";
const maplibreWorkerPlugin = {
  name: "atlasdraw-maplibre-worker",
  apply: "build" as const,
  enforce: "pre" as const,
  resolveId(source: string) {
    return source === `${MAPLIBRE_WORKER}?worker&url`
      ? MAPLIBRE_WORKER_URL
      : null;
  },
  load(
    this: {
      emitFile: (chunk: { type: "chunk"; id: string; name: string }) => string;
    },
    id: string,
  ) {
    if (id !== MAPLIBRE_WORKER_URL) {
      return null;
    }
    const ref = this.emitFile({
      type: "chunk",
      id: MAPLIBRE_WORKER,
      // src/lib/bootPayload.ts finds the worker by this name.
      name: "maplibre-gl-worker",
    });
    return `export default import.meta.ROLLUP_FILE_URL_${ref};`;
  },
};

// layerStyle.ts needs MapLibre's style validator. The npm package that has it
// is also inside MapLibre's shared module, so it shipped twice: 29 KB gzip in
// the boot of both routes. This gives layerStyle.ts the copy in MapLibre.
//
// The build takes MapLibre from its -dev files for that. They have the same
// source as the others and no debug code; the difference is that they are not
// minified, which our own build does, and that their exports can be found by
// name. The page, the shared module and the worker must all be -dev files, or
// the shared module ships twice.
//
// Build only: the dev server and the unit tests use the npm package.
// maplibreStyleSpec.test.ts compares the two copies. Without this plugin in the
// list below, the build works and ships the two copies again.
const MAPLIBRE_STYLE_SPEC = "\0atlasdraw:maplibre-style-spec";
const MAPLIBRE_DEV_FILES: Record<string, string> = {
  "maplibre-gl": "maplibre-gl/dist/maplibre-gl-dev.mjs",
  [MAPLIBRE_WORKER]: "maplibre-gl/dist/maplibre-gl-worker-dev.mjs",
};
const maplibreStyleSpecPlugin = {
  name: "atlasdraw-maplibre-style-spec",
  apply: "build" as const,
  enforce: "pre" as const,
  // Before Rollup resolves a -dev file, so a missing one gets our message.
  buildStart() {
    styleSpecModule();
  },
  resolveId(
    this: { resolve: (id: string, importer?: string) => Promise<unknown> },
    source: string,
    importer?: string,
  ) {
    if (source === "@maplibre/maplibre-gl-style-spec") {
      return MAPLIBRE_STYLE_SPEC;
    }
    const devFile = MAPLIBRE_DEV_FILES[source];
    return devFile ? this.resolve(devFile, importer) : null;
  },
  load(id: string) {
    return id === MAPLIBRE_STYLE_SPEC ? styleSpecModule() : null;
  },
};

// ExportDialog fetches the PDF writer's chunk before it imports it, so it needs
// the chunk's URL. Not emitFile, as for the worker above: that makes the writer
// an entry, and Rollup then splits the boot chunks, 2 KB gzip more for every
// visitor. Build only: in the dev server Vite's own `?url` answers.
const PDF_WRITER_URL = "\0atlasdraw:pdf-writer-url";
const PDF_WRITER_PLACEHOLDER = '"__PDF_WRITER_URL__"';
const pdfWriterUrlPlugin = {
  name: "atlasdraw-pdf-writer-url",
  apply: "build" as const,
  enforce: "pre" as const,
  resolveId(source: string) {
    return source.endsWith("/print-pdf.ts?url") ? PDF_WRITER_URL : null;
  },
  load(id: string) {
    return id === PDF_WRITER_URL
      ? `export default ${PDF_WRITER_PLACEHOLDER};`
      : null;
  },
  renderChunk(
    code: string,
    _chunk: unknown,
    _options: unknown,
    meta: { chunks: Record<string, { name: string; fileName: string }> },
  ) {
    if (!code.includes(PDF_WRITER_PLACEHOLDER)) {
      return null;
    }
    const writers = Object.values(meta.chunks).filter(
      (c) => c.name === "print-pdf",
    );
    if (writers.length !== 1) {
      throw new Error(`Expected 1 print-pdf chunk, got ${writers.length}`);
    }
    // Rollup puts the real hash in this name later. All chunks share a folder.
    const file = path.posix.basename(writers[0].fileName);
    return code.replace(
      PDF_WRITER_PLACEHOLDER,
      `new URL("${file}", import.meta.url).href`,
    );
  },
};

// pmtiles is built with a helper that sets the name of each class and function.
// Rollup cannot see that the call is harmless, so it kept what nothing here
// uses: a Leaflet layer, a file source and a second cache, 0.9 KB gzip in the
// boot of both routes. The comment tells it, but only on a `const`.
const PMTILES_NAME_HELPER =
  /\bvar (?=\w+=\(\w+,\w+\)=>\w+\(\w+,"name",\{value:\w+,configurable:!0\}\);)/;
const pmtilesTreeShakePlugin = {
  name: "atlasdraw-pmtiles-tree-shake",
  apply: "build" as const,
  transform(code: string, id: string) {
    if (!id.includes("/node_modules/pmtiles/")) {
      return null;
    }
    if (!PMTILES_NAME_HELPER.test(code)) {
      throw new Error(
        "pmtiles has no name helper of the known form. If its unused code " +
          "stays out of the build without this plugin, delete the plugin.",
      );
    }
    return {
      code: code.replace(PMTILES_NAME_HELPER, "/*#__NO_SIDE_EFFECTS__*/const "),
      map: null,
    };
  },
};

// Which modules share a chunk. A chunk's name is a hash of its content, and its
// content has the names of the chunks it imports. The entry holds the names of
// all the lazy chunks, so it changes in almost every deploy; a chunk that
// imports it then changes too. So the entry keeps only main.tsx and App.tsx,
// and what they share with the rest goes to chunks that change less often.
// In the same way, `map` holds the app's code that both routes run, so the
// drawing engine and the fork's editor keep their names when only the app
// changed. The boot-size gate fails if a chunk imports the entry, and
// stableEnginePlugin stops the build if the engine loads the app's code.
const ENTRY_MODULES = ["src/main.tsx", "src/App.tsx"].map((f) =>
  path.resolve(__dirname, f),
);
const [EDITOR_ROOT, VIEWER_ROOT] = ["MapEditor", "EmbedView"].map((name) =>
  path.resolve(__dirname, `src/components/${name}.tsx`),
);
// Not all of packages/data: the viewer's imports reach its zip and CSV code,
// which only the editor keeps.
const MAP_MODULES =
  /\/apps\/atlas-app\/src\/|\/packages\/(basemap|geo|tools)\/|\/packages\/data\/src\/(geojson|migrations|manifest-schema|limits|format|base64url|link)\.ts$/;
const stableChunks = (() => {
  let base: Set<string> | undefined;
  let editor: Set<string> | undefined;
  let viewer: Set<string> | undefined;
  return (id: string, { getModuleInfo }: Rollup.ManualChunkMeta) => {
    // What the roots import statically, without the roots.
    const importsOf = (roots: string[]) => {
      const all = new Set(roots);
      // A Set also visits what is added while it is walked.
      for (const seen of all) {
        getModuleInfo(seen)?.importedIds.forEach((dep) => all.add(dep));
      }
      roots.forEach((root) => all.delete(root));
      return all;
    };
    if (
      /\/node_modules\/(react|react-dom|scheduler|zod)\//.test(id) ||
      id.startsWith("\0commonjsHelpers") ||
      id.startsWith("\0vite/preload-helper")
    ) {
      return "vendor";
    }
    if (/\/maplibre-gl\/dist\/maplibre-gl(-dev)?\.mjs$/.test(id)) {
      return "maplibre";
    }
    // Not with the one above: MapLibre's worker imports this one alone.
    if (
      /\/maplibre-gl\/dist\/maplibre-gl-shared(-dev)?\.mjs$/.test(id) ||
      id === MAPLIBRE_STYLE_SPEC
    ) {
      return MAPLIBRE_SHARED;
    }
    base ??= importsOf(ENTRY_MODULES);
    if (base.has(id)) {
      // The page's own style sheets stay with the entry.
      return /(?<!\.module)\.css$/.test(id) ? undefined : "base";
    }
    editor ??= importsOf([EDITOR_ROOT]);
    viewer ??= importsOf([VIEWER_ROOT]);
    return editor.has(id) &&
      viewer.has(id) &&
      (MAP_MODULES.test(id) || id === MAPLIBRE_WORKER_URL)
      ? "map"
      : undefined;
  };
})();

const FORK_EDITOR = path.resolve(
  __dirname,
  "../../packages/excalidraw/index.tsx",
);
const stableEnginePlugin = {
  name: "atlasdraw-stable-engine",
  apply: "build" as const,
  generateBundle(_: unknown, bundle: Rollup.OutputBundle) {
    const chunks = Object.values(bundle).filter((c) => c.type === "chunk");
    const app = appModulesLoadedBy(chunks, FORK_EDITOR);
    if (app.length > 0) {
      throw new Error(
        "The drawing engine loads the app's code, so a change in it renames " +
          `the engine (stableChunks in vite.config.ts):\n  ${app.join("\n  ")}`,
      );
    }
  },
};

export default defineConfig({
  base: BASE,
  define: {
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(APP_VERSION),
  },
  plugins: [
    react(),
    pmtilesNotFoundPlugin,
    pmtilesTreeShakePlugin,
    maplibreWorkerPlugin,
    maplibreStyleSpecPlugin,
    pdfWriterUrlPlugin,
    copyPublicAssetsPlugin,
    buildHashPlugin,
    earlyBasemapPlugin,
    preloadRoutesPlugin,
    cspPlugin,
    stableEnginePlugin,
    routePagesPlugin,
    precompressPlugin,
  ] as any,
  // The import worker (src/lib/import.worker.ts) imports the parsers, which
  // split into chunks; only an ES-module worker can load chunks.
  worker: { format: "es" },
  build: {
    // See copyPublicAssetsPlugin — selective replacement for the blanket
    // public/ copy that dragged a 4.9 GB local archive through dist/.
    copyPublicDir: false,
    // unicode-range loads each part of a font only when a map uses its
    // characters. Vite's default puts files under 4 KB in the script, where
    // every visitor downloads them. undefined keeps the default.
    assetsInlineLimit: (file: string) =>
      file.endsWith(".woff2") ? false : undefined,
    rollupOptions: {
      output: {
        manualChunks: stableChunks,
        // Otherwise Rollup puts what `map` imports, the drawing engine, in it.
        onlyExplicitManualChunks: true,
      },
    },
  },
  server: {
    port: 5174,
    fs: {
      allow: [path.resolve(__dirname), path.resolve(__dirname, "../..")],
    },
  },
  resolve: {
    dedupe: ["react", "react-dom", "maplibre-gl"],
    alias: [
      {
        find: /^@atlasdraw\/common$/,
        replacement: path.resolve(
          __dirname,
          "../../packages/common/src/index.ts",
        ),
      },
      {
        find: /^@atlasdraw\/common\/(.*?)/,
        replacement: path.resolve(__dirname, "../../packages/common/src/$1"),
      },
      {
        find: /^@atlasdraw\/element$/,
        replacement: path.resolve(
          __dirname,
          "../../packages/element/src/index.ts",
        ),
      },
      {
        find: /^@atlasdraw\/element\/(.*?)/,
        replacement: path.resolve(__dirname, "../../packages/element/src/$1"),
      },
      {
        find: /^@atlasdraw\/excalidraw$/,
        replacement: path.resolve(
          __dirname,
          "../../packages/excalidraw/index.tsx",
        ),
      },
      {
        find: /^@atlasdraw\/excalidraw\/(.*?)/,
        replacement: path.resolve(__dirname, "../../packages/excalidraw/$1"),
      },
      {
        find: /^@atlasdraw\/math$/,
        replacement: path.resolve(
          __dirname,
          "../../packages/math/src/index.ts",
        ),
      },
      {
        find: /^@atlasdraw\/math\/(.*?)/,
        replacement: path.resolve(__dirname, "../../packages/math/src/$1"),
      },
      {
        find: /^@atlasdraw\/utils$/,
        replacement: path.resolve(
          __dirname,
          "../../packages/utils/src/index.ts",
        ),
      },
      {
        find: /^@atlasdraw\/utils\/(.*?)/,
        replacement: path.resolve(__dirname, "../../packages/utils/src/$1"),
      },
    ],
  },
});
