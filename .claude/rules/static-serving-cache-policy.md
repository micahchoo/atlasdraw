---
paths:
  - code/apps/atlas-app/nginx.conf
  - code/apps/atlas-app/Dockerfile
  - .github/workflows/publish-docker.yml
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
