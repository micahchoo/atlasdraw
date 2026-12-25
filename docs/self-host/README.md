# Host Atlasdraw yourself

Atlasdraw is a folder of files. Any web server can serve it. No database, no account system, nothing to back up on the server: each person's maps are in their own browser.

## With Docker

```bash
git clone https://github.com/micahchoo/atlasdraw.git
cd atlasdraw
docker build -f code/apps/atlas-app/Dockerfile -t atlasdraw .
docker run -d -p 3000:3000 atlasdraw
```

Open <http://localhost:3000>. The image is nginx on port 3000, as a user without root.

Put your own HTTPS proxy in front of it before you give the address to others. Without HTTPS a browser refuses the clipboard, so **Copy link** does not work.

## Without Docker

You need Node 22.

```bash
cd atlasdraw/code
corepack enable
yarn install
yarn build        # writes apps/atlas-app/dist
```

Copy `apps/atlas-app/dist` to your server. The server must do three things:

1. Send `index.html` for a path that is not a file, such as `/m` and `/embed`. `dist/m.html`, `dist/embed.html` and `dist/404.html` are copies of it, for hosts such as GitHub Pages that look for a file.
2. Answer range requests for `/data/*.pmtiles`. The bundled map reads parts of that file.
3. Not cache `index.html`. Files in `/assets/` have a new name in each build, so they can be cached for ever.

`code/apps/atlas-app/nginx.conf` does all three.

For a site under a path, such as `https://example.org/maps/`, build with `BASE_PATH=/maps/ yarn build`.

## Settings

The editor reads its settings when you build it, not when it runs. `code/apps/atlas-app/.env.example` lists them all. The Docker build takes the ones marked with a star as `--build-arg`.

| Setting | Default | What it does |
| --- | --- | --- |
| `VITE_ALLOW_REMOTE_BASEMAPS` \* | `true` | `false` keeps only the bundled maps, "Light" and "Dark" |
| `VITE_GEOCODER_ENDPOINT` \* | `https://photon.komoot.io` | The search of all streets and places. Empty turns it off; city search still works |
| `VITE_CSP_CONNECT_SRC` \* | empty | More tile servers that the page may use, with spaces between |
| `VITE_EMBED_ENABLED` | `true` | `false` turns off `/embed` |
| `VITE_PMTILES_PATH` | the bundled file | Another map file |

One setting works at run time: `EMBED_FRAME_ANCESTORS` limits which sites may embed a map. For example, `docker run -e EMBED_FRAME_ANCESTORS="https://news.example" …`.

## A network with no way out

```bash
docker build -f code/apps/atlas-app/Dockerfile \
  --build-arg VITE_ALLOW_REMOTE_BASEMAPS=false \
  --build-arg VITE_GEOCODER_ENDPOINT= \
  -t atlasdraw .
```

The browser then asks only your server. The bundled map shows countries, cities, main roads and water, and no streets. For streets in one area, make a map file and mount it over the bundled one:

```bash
# Bengaluru, zoom 0 to 15. Needs the pmtiles program.
make -f infra/Makefile basemap-region BBOX=77.45,12.83,77.75,13.10
docker run -d -p 3000:3000 \
  -v "$PWD/infra/data/region.pmtiles:/usr/share/nginx/html/data/world-low-zoom.pmtiles:ro" \
  atlasdraw
```

## Update

Pull, build and run again. The maps are in the browsers, so nothing moves. Keep the same address: a browser keeps its maps per address, and a new address starts with none. Before you change the address, ask people to use **My maps → Back up my maps**.
