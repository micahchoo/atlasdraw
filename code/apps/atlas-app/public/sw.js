// The asset worker. On a later visit, a file of the build comes from the
// browser's cache and the server is not asked about it. The names in assets/
// hold a hash of the content, so a stored file is never out of date.
//
// Do not delete this file: a browser that has the worker keeps it. How to
// remove it, and why it is here: .claude/rules/static-serving-cache-policy.md.

const ASSETS = new URL("assets/", self.registration.scope).href;

// The street tiles and the map's icons, on another host. WebKit does not look
// in its cache for a file that a worker leaves to it, so these came again on
// each visit. Not for a raster tile: MapLibre stops those itself, see below.
const STREETS = /\.pbf$|\/sprites\//;

/** Street files that have no answer yet. */
const waiting = new Set();

// Before the answer starts, no browser tells a worker that the page dropped a
// request, and the worker would download the whole tile for nobody. So the
// page says it (packages/basemap/src/shared-tiles.ts).
self.addEventListener("message", ({ data, source }) => {
  for (const one of waiting) {
    // `at`: the page may already have asked for the same tile again.
    if (one.url === data.stop && one.client === source.id && one.at < data.at) {
      one.abort.abort();
    }
  }
});

async function streets({ request, clientId }) {
  const one = {
    url: request.url,
    client: clientId,
    at: Date.now(),
    abort: new AbortController(),
  };
  waiting.add(one);
  try {
    return await fetch(request, { signal: one.abort.signal });
  } finally {
    waiting.delete(one);
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.mode === "navigate") {
    return;
  }
  if (!request.url.startsWith(ASSETS)) {
    if (STREETS.test(request.url)) {
      event.respondWith(streets(event));
    }
    return;
  }
  event.respondWith(
    fetch(request, { cache: "force-cache" }).then(
      // The browser also stores a 404 from the middle of a deploy.
      (stored) => (stored.ok ? stored : fetch(request, { cache: "no-cache" })),
      () => fetch(request),
    ),
  );
});
