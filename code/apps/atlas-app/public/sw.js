// The asset worker. On a later visit, a file of the build comes from the
// browser's cache and the server is not asked about it. The names in assets/
// hold a hash of the content, so a stored file is never out of date.
//
// Do not delete this file: a browser that has the worker keeps it. How to
// remove it, and why it is here: .claude/rules/static-serving-cache-policy.md.

const ASSETS = new URL("assets/", self.registration.scope).href;

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (
    request.method !== "GET" ||
    request.mode === "navigate" ||
    !request.url.startsWith(ASSETS)
  ) {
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
