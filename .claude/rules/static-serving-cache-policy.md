---
paths:
  - code/apps/atlas-app/nginx.conf
  - code/apps/atlas-app/Dockerfile
  - .github/workflows/publish-docker.yml
  - code/apps/atlas-app/public/sw.js
  - code/apps/atlas-app/src/main.tsx
  - code/apps/atlas-app/e2e-build/asset-worker.spec.ts
  - code/packages/basemap/src/shared-tiles.ts
  - code/packages/basemap/src/pmtiles-protocol.ts
tags: [performance, caching, deploy]
priority: normal
source: hand-written
---

# The cache policy of the web image

`nginx.conf` serves the image. GitHub Pages sets its own headers, and no file
here changes them. `/m` and `/embed` must serve `index.html`: nginx does it
with `try_files`, Pages with `m.html`, `embed.html` and `404.html`.

The policy is two paired rules, and they are only correct together:

- `/assets/*` → `public, max-age=31536000, immutable` (Vite content-hashes
  these; a new build means a new name).
- `index.html` → `no-cache` (it names those hashed files; a cached document
  outlives the chunks it points at).

Ship one without the other and you get either pointless revalidation or an
app that boots against 404s.

Two further traps:

- `/assets/` uses `try_files $uri =404`, deliberately **not** the SPA
  fallback. With the fallback, a missing chunk returns `index.html` under a
  `.js` URL and the browser reports a MIME error instead of the real 404.
- `location = /index.html` catches every SPA deep link, not just literal
  requests for `/index.html`, because `try_files`' internal redirect
  re-enters location matching. Don't "fix" it by adding a rule to
  `location /`.

Verify with real nginx, not by reading the conf:

```
docker run -d --name hdr -p 3399:3000 \
  -v "$PWD/nginx.conf:/etc/nginx/conf.d/default.conf:ro" \
  -v "$PWD/dist:/usr/share/nginx/html:ro" nginx:alpine
```

then check `Cache-Control` on `/`, a deep link, a hashed asset, and a missing
asset. The expected table is in the audit doc.

## Precompression

`precompressPlugin` in `apps/atlas-app/vite.config.ts` emits a `.gz` sibling
for every `.js/.css/.html/.svg/.json` over 1 KB; `gzip_static on` serves them.

- **Never add binary extensions to `PRECOMPRESS_EXTENSIONS`.** `.pmtiles` must
  stay uncompressed — MapLibre range-requests it, and `gzip_static` serving a
  whole-file `.gz` would break that.
- **`/basemap/` glyphs (`.pbf`) are gzipped by nginx per request**, about 40%
  smaller; siblings would add 9.6 MB to the image. `.pbf` and `.pmtiles` have
  the same type (`application/octet-stream`), so `gzip on` stays inside that
  location. In `/data/` it would remove range requests. CI's image job
  checks both.
- GitHub Pages ignores siblings and compresses on its own. The
  siblings exist for the nginx path only.

## The asset worker

GitHub Pages lets a browser keep a file for 10 minutes; then the browser asks
again. Pages serves the site from two copies, unpacked some seconds apart, and
the ETag holds that time. When the other copy answers, an unchanged file comes
again in full (326 kB for the map's code). `public/sw.js` stops those
questions: a hashed file that the browser has stored is used without one.
After a deploy that holds only for a file that kept its name, so the build
keeps names stable: see "No chunk imports the page entry" in `boot-payload.md`.

- **`force-cache` only for a GET under `assets/`.** Those names hold a hash.
  A page navigation must stay with the browser: `index.html` is how a visitor
  gets a new deploy. `data/` and `basemap/` have no hash in their names.
- **The worker also answers for street tiles (`.pbf`), `/sprites/` and, only in
  WebKit, the parts of a `.pmtiles`**, with a plain `fetch` that obeys the usual
  cache rules. In Chromium it gains nothing for a part, and a quick zoom out
  then seemed to download a little more of the archive, also with the stop
  message below. No `force-cache` there: those names hold no hash. When a
  deploy changes the archive's ETag, its header and parts come again once. When
  a worker leaves a file to the browser, WebKit (Safari) does not look in its
  cache: each later visit downloaded the streets again, about 1 MB, or 61 to
  132 kB of the bundled map for the "Light" basemap. Chromium does not do this,
  and CI has no WebKit, so test a change here in one, with a stored profile and
  without `page.route()`.
- **A file that the worker answers for has lost its stop button.** When the
  page drops a request before the answer starts, no browser tells the worker,
  and the worker downloads the file to the end. `event.request.signal` does not
  fire either. On a slow line, one quick zoom out then downloaded 11 MB in
  place of 0.2 MB. So `shared-tiles.ts` and `pmtiles-protocol.ts` send the
  worker `{ stop, at }`. `stop` is the whole URL, and for a part of an archive
  the text of its `Range` header comes after it, because all parts have one URL.
  Do not add a kind of file that MapLibre itself drops (a raster tile) without
  such a message. In WebKit a raster tile still comes again on each visit.
  Two gaps are known. In WebKit, a reader who leaves the page before the answer
  for a tile or a part starts sends no stop, and those on the way (0.8 MB of
  tiles in one test) come to the end. The map that `export.ts` draws for a
  picture does not use `shared-tiles.ts`, so its street tiles send none either.
- **No Cache Storage.** The browser's own cache is the only store, so there is
  no list of files and nothing to clean up. The worker does not open the app
  without a connection.
- **Keep the second request when the answer is not ok.** The browser stores a
  404 from the middle of a deploy. Without the second request that 404 is used
  again and again, and the map does not open.
- **It does not take over the page that installs it** (no `clients.claim`), so
  the first visit is as before.
- **To remove it, do not delete `sw.js`.** A browser that has the worker keeps
  it when the file is gone. Take the registration out of `main.tsx`, and
  replace the text of `sw.js` with this. Leave that file in place for good:

  ```js
  self.addEventListener("install", () => self.skipWaiting());
  self.addEventListener("activate", (event) =>
    event.waitUntil(self.registration.unregister())
  );
  ```

  The browser looks for a new `sw.js` at each visit, so the worker is gone
  after one visit.

`e2e-build/asset-worker.spec.ts` checks a second visit, a street tile
and its stop, a new deploy, a stored 404 and the removal, in Chromium.
