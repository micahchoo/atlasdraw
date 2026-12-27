// Serve dist/ the way GitHub Pages serves the project site, for the
// production e2e (playwright.build.config.ts) and for the dev e2e on CI
// (playwright.config.ts).
//
//   node e2e-build/serve-pages.mjs <dist> <port> [base path]
//
// - Everything is under the base path: /atlasdraw/ unless another is given, as
//   on https://<user>.github.io/atlasdraw/.
// - A path without an extension gets the .html file of that name: /m is m.html.
// - A path with no file gets 404.html WITH status 404, as on Pages.
//   `vite preview` answers index.html with 200.
// - Range requests get 206: the basemap archive (.pmtiles) is read by range.
// - Files have an ETag and a cache life of 10 minutes. page.route() in a test
//   turns the browser's cache off, so only a test without it sees this.

import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";

const [distArg, portArg, baseArg] = process.argv.slice(2);
const dist = resolve(distArg ?? "dist");
const port = Number(portArg ?? 5317);
const BASE = baseArg ?? "/atlasdraw/";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".pmtiles": "application/octet-stream",
};

function fileFor(pathname) {
  if (!pathname.startsWith(BASE)) {
    return null;
  }
  const rel = normalize(decodeURIComponent(pathname.slice(BASE.length)));
  if (rel.startsWith("..")) {
    return null;
  }
  let file = join(dist, rel);
  if (!existsSync(file) && existsSync(`${file}.html`)) {
    return `${file}.html`;
  }
  if (existsSync(file) && statSync(file).isDirectory()) {
    file = join(file, "index.html");
  }
  return existsSync(file) ? file : null;
}

createServer((req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://localhost");
  const file = fileFor(pathname);
  if (!file) {
    res.writeHead(404, { "Content-Type": TYPES[".html"] });
    createReadStream(join(dist, "404.html")).pipe(res);
    return;
  }
  const { size, mtimeMs } = statSync(file);
  const cache = {
    ETag: `"${Math.floor(mtimeMs).toString(16)}-${size.toString(16)}"`,
    "Cache-Control": "max-age=600",
  };
  const type = TYPES[extname(file)] ?? "application/octet-stream";
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (range) {
    const start = range[1] ? Number(range[1]) : size - Number(range[2]);
    const end = range[1] && range[2] ? Number(range[2]) : size - 1;
    res.writeHead(206, {
      "Content-Type": type,
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Content-Length": end - start + 1,
      "Accept-Ranges": "bytes",
      ...cache,
    });
    createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": size,
    "Accept-Ranges": "bytes",
    ...cache,
  });
  createReadStream(file).pipe(res);
}).listen(port, () => {
  // eslint-disable-next-line no-console -- the server says where it listens
  console.log(`pages: ${dist} at http://localhost:${port}${BASE}`);
});
