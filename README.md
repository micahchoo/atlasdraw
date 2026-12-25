# Atlasdraw

Draw on a real map, then send the map as a link.

**Try it: <https://micahchoo.github.io/atlasdraw/>.** No account, nothing to install.

You draw with the [Excalidraw](https://github.com/excalidraw/excalidraw) tools on a [MapLibre](https://maplibre.org/) map. Each shape stays at its place on the ground when you move or zoom. The link holds the whole map, so there is no server that keeps your work.

## What it does

- **Draw:** freehand, shapes, arrows, text, and pins with a title, a note, a link and a photo.
- **Find:** cities as you type. Streets and addresses when you ask for them.
- **Import:** GeoJSON, CSV, Shapefile (zip), KML, KMZ, GPX and GeoTIFF. Colour a layer by a column, show a heatmap or clusters, filter it, read its table.
- **Measure:** distance, area and radius on the ground.
- **Send:** a link, an `<iframe>`, or a file. Export PNG, PDF, GeoJSON, CSV, KML and GPX.

## What it does not do

- Two people cannot edit one map at the same time.
- A link is a copy. Your later changes do not reach the person who has it.
- A map over about 700 KB compressed does not fit in a link. Send the file.
- Your maps are in one browser. If you clear its data, they are gone, unless you made a backup in **My maps**.

## Run it

You need Node 22.

```bash
cd code
corepack enable
yarn install
yarn start        # http://localhost:5174
```

To put it on your own server, read [`docs/self-host/README.md`](docs/self-host/README.md). It is a folder of files.

## Where things are

| Path                                                   | What                                                                            |
| ------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `code/apps/atlas-app`                                  | The app: the editor, the viewer (`/m`) and the embed (`/embed`)                 |
| `code/packages/{geo,basemap,tools,data}`               | World coordinates, the map, the pin and measure tools, file reading and writing |
| `code/packages/{excalidraw,element,math,common,utils}` | The Excalidraw fork, which Atlasdraw owns ([`VENDOR.md`](VENDOR.md))            |
| [`docs/architecture/adr`](docs/architecture/adr/)      | The seven decisions that hold today                                             |
| [`PRD.md`](PRD.md)                                     | Who it is for, and what comes next                                              |
| [`SECURITY.md`](SECURITY.md)                           | What can attack a user, and what stops it                                       |

## Licence

The app is AGPL-3.0. The libraries are MIT or MPL-2.0. [`code/LICENSING.md`](code/LICENSING.md) says which, and what that permits.
