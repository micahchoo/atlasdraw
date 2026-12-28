// SPDX-License-Identifier: AGPL-3.0-only
//
// The early tile must be a tile of the view that the viewer opens on. So each
// link here goes through both: warmBasemap, which works the view out from the
// start of the link, and the viewer's own code (loadShareDocument, contentBox,
// pinPlaces, useEmbedCamera). Only MapLibre is a stand-in, which fits a box as
// MapLibre does: jsdom has no WebGL.

import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  REFERENCE_ZOOM,
  mercatorX,
  mercatorY,
  toLngLat,
  toScene,
} from "@atlasdraw/geo";

import type { AtlasdrawDocument } from "@atlasdraw/data";
import type { FeatureCollection } from "geojson";

import { useEmbedCamera, type EmbedMap } from "../hooks/useEmbedCamera";
import { fromFile } from "../state/documentIO";
import { loadShareDocument } from "../state/loadShareDocument";
import { savedDocument } from "../state/__tests__/fixtures/documentWorld";

import { contentBox, parseEmbedOptions } from "./embed";
import { pinPlaces } from "./pinPlaces";
import { makeShareLink } from "./shareLink";
import { warmBasemap } from "./warmBasemap";

const LISBON = [-9.14, 38.71] as const;
/** The world of a new map (packages/data/src/link.ts). */
const WORLD = { z0: REFERENCE_ZOOM, origin: { x: 2 ** 30, y: 2 ** 30 } };
const PNG = new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)]);
const PHONE = { width: 390, height: 844 };
const LAPTOP = { width: 1440, height: 900 };
const FRAME = { width: 640, height: 400 };

const fetchMock = vi.fn(async (_url: string) =>
  Response.json({ tiles: ["https://t.example/{z}/{x}/{y}.pbf"], maxzoom: 14 }),
);

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  // jsdom has no canvas: each letter is 8 px wide.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    measureText: (text: string) => ({ width: text.length * 8 }),
  } as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Fields = Record<string, unknown>;

/** What a test draws, in screen pixels from the middle at the saved zoom. */
interface Drawn {
  zoom: number;
  elements?: Fields[];
  /** The points of a data layer. */
  points?: number[][];
  /** Two corners of a picture on the map. */
  picture?: number[][];
  layersVisible?: boolean;
}

async function shareHash({
  zoom,
  elements = [],
  points = [],
  picture,
  layersVisible: visible = true,
}: Drawn) {
  const px = 2 ** (REFERENCE_ZOOM - zoom);
  const middle = toScene(WORLD, ...LISBON);
  const scene = elements.map(({ x, y, width, height, points, ...rest }, i) => ({
    id: `el-${i}`,
    angle: 0,
    x: middle.x + (x as number) * px,
    y: middle.y + (y as number) * px,
    // A pin is one scene unit wide (PIN_SIZE), however far out it was made.
    width: width ? (width as number) * px : 1,
    height: height ? (height as number) * px : 1,
    ...(points
      ? { points: (points as number[][]).map((p) => p.map((n) => n * px)) }
      : {}),
    ...rest,
    customData: { atlas: { unit: px }, ...(rest.customData as Fields) },
  }));
  const lngLat = ([x, y]: number[]) => {
    const at = { x: middle.x + x * px, y: middle.y + y * px };
    const { lng, lat } = toLngLat(WORLD, at);
    return [lng, lat];
  };
  const features = points.map((at) => ({
    type: "Feature" as const,
    properties: {},
    geometry: { type: "Point" as const, coordinates: lngLat(at) },
  }));
  const layers: Fields[] = [];
  if (points.length) {
    layers.push({
      kind: "data",
      id: "dl:places",
      label: "Places",
      visible,
      source: "data/layer-dl:places.geojson",
      featureCount: points.length,
      style: {},
    });
  }
  if (picture) {
    const [[x1, y1], [x2, y2]] = picture;
    const corners = [
      [x1, y1],
      [x2, y1],
      [x2, y2],
      [x1, y2],
    ].map(lngLat);
    layers.push({
      kind: "raster",
      id: "rl:plan",
      label: "Plan",
      visible,
      corners,
      opacity: 1,
      imageKey: "plan",
    });
  }
  const link = await makeShareLink(
    savedDocument({
      manifest: {
        version: 2,
        title: "A map",
        basemap: { type: "registry", id: "openfreemap-bright" },
        camera: { center: [...LISBON], zoom, bearing: 0, pitch: 0 },
        world: WORLD,
        layers,
      } as never,
      scene: scene as unknown as AtlasdrawDocument["scene"],
      layers: new Map<string, FeatureCollection>([
        ["dl:places", { type: "FeatureCollection", features }],
      ]),
      files: new Map(picture ? [["plan", PNG]] : []),
    }),
  );
  return new URL(link!.url).hash;
}

const pin = (x: number, y: number, title?: string) => ({
  type: "ellipse",
  x,
  y,
  customData: { tool: "pin", ...(title ? { pin: { title } } : {}) },
});
const box = (x: number, y: number, extra: Fields = {}) => ({
  type: "rectangle",
  x,
  y,
  width: 100,
  height: 60,
  ...extra,
});

const note = (x: number, y: number, text: string) => ({
  type: "text",
  x,
  y,
  width: 90,
  height: 25,
  fontSize: 2 ** (REFERENCE_ZOOM - 11.1) * 20,
  fontFamily: 5,
  textAlign: "left",
  verticalAlign: "top",
  containerId: null,
  autoResize: true,
  lineHeight: 1.25,
  text,
  originalText: text,
});

/** A flat map of the world that fits a box as MapLibre does. */
function flatMap({ width, height }: typeof PHONE, zoom: number) {
  let at = { x: mercatorX(LISBON[0], 0), y: mercatorY(LISBON[1], 0), zoom };
  const lngLat = (x: number, y: number) =>
    toLngLat({ z0: 0, origin: { x: 0, y: 0 } }, { x, y });
  /** The place that is `x`, `y` screen pixels from the middle. */
  const seen = (x: number, y: number) =>
    lngLat(at.x + x / 2 ** at.zoom, at.y + y / 2 ** at.zoom);
  const map = {
    cooperativeGestures: { enable() {}, disable() {} },
    on() {},
    off() {},
    getZoom: () => at.zoom,
    getCenter: () => lngLat(at.x, at.y),
    getContainer: () => ({ clientWidth: width }),
    project: ([lng]: number[]) => ({
      x: (mercatorX(lng, 0) - at.x) * 2 ** at.zoom + width / 2,
    }),
    getBounds: () => ({
      getWest: () => seen(-width / 2, 0).lng,
      getEast: () => seen(width / 2, 0).lng,
      getNorth: () => seen(0, -height / 2).lat,
      getSouth: () => seen(0, height / 2).lat,
    }),
    jumpTo: (to: { center: { lng: number; lat: number }; zoom: number }) => {
      const { lng, lat } = to.center;
      at = { x: mercatorX(lng, 0), y: mercatorY(lat, 0), zoom: to.zoom };
    },
    fitBounds: (
      [[west, south], [east, north]]: number[][],
      opts: { padding: number | Record<string, number>; maxZoom: number },
    ) => {
      const same = opts.padding as number;
      const { left, right, top, bottom } =
        typeof opts.padding === "number"
          ? { left: same, right: same, top: same, bottom: same }
          : opts.padding;
      const [x1, x2] = [mercatorX(west, 0), mercatorX(east, 0)];
      const [y1, y2] = [mercatorY(north, 0), mercatorY(south, 0)];
      const scaleX = (width - left - right) / (x2 - x1);
      const scaleY = (height - top - bottom) / (y2 - y1);
      if (scaleX < 0 || scaleY < 0) {
        return;
      }
      const to = Math.min(Math.log2(Math.min(scaleX, scaleY)), opts.maxZoom);
      at = {
        x: (x1 + x2) / 2 + (right - left) / 2 / 2 ** to,
        y: (y1 + y2) / 2 + (bottom - top) / 2 / 2 ** to,
        zoom: to,
      };
    },
  };
  /** The tile in the middle of the screen. */
  const tile = () => {
    const z = Math.min(14, Math.floor(at.zoom));
    const part = (n: number) => Math.floor((n / 512) * 2 ** z);
    return `https://t.example/${z}/${part(at.x)}/${part(at.y)}.pbf`;
  };
  return { map: map as unknown as EmbedMap, tile };
}

/** The tile that the viewer needs first, by the viewer's own code. */
async function shownTile(
  page: "m" | "embed",
  hash: string,
  screen: typeof PHONE,
  zoom: number,
  search: string,
) {
  const opened = await loadShareDocument(hash.slice(1));
  if (opened.kind !== "ready") {
    throw new Error(opened.message);
  }
  const { overlays = [], featureCollections = {} } = fromFile(opened.admitted);
  const { manifest, scene } = opened.admitted.doc;
  const elements = scene as unknown as Parameters<typeof pinPlaces>[0];
  const doc = { world: manifest.world, overlays, featureCollections };
  // The head bar of /m is 40 px (EmbedView.module.css).
  const height = screen.height - (page === "m" ? 40 : 0);
  const { map, tile } = flatMap({ ...screen, height }, zoom);
  const content = contentBox(doc, elements);
  const pins = pinPlaces(elements, manifest.world).features;
  const options = parseEmbedOptions(search, page === "m" ? "share" : "minimal");
  renderHook(() => useEmbedCamera(map, options, content, pins));
  return tile();
}

/** The tile that the page asks for before the viewer's code is here. */
async function earlyTile(
  page: "m" | "embed",
  hash: string,
  screen: typeof PHONE,
  search: string,
) {
  vi.stubGlobal("innerWidth", screen.width);
  vi.stubGlobal("innerHeight", screen.height);
  vi.stubGlobal("matchMedia", () => ({ matches: screen.width <= 688 }));
  await warmBasemap(
    { embedEnabled: true },
    { pathname: `/${page}`, search, hash },
  );
  return fetchMock.mock.calls.map(([url]) => url)[1];
}

const MAPS: Record<string, Drawn> = {
  "one pin": { zoom: 12.3, elements: [pin(40, 30, "Here")] },
  "pins far apart": { zoom: 17, elements: [pin(-1300, 0), pin(1100, 300)] },
  "a tall drawing": { zoom: 14.9, elements: [box(0, -900), box(9, 900)] },
  "a long title at the edge": {
    zoom: 13.05,
    elements: [pin(-150, 0), pin(140, 40, "The Bridge Inn, at the back door")],
  },
  "a note": {
    zoom: 11.1,
    elements: [box(-500, 0), note(300, 0, "Turn left")],
  },
  "a line": {
    zoom: 9.7,
    elements: [
      {
        type: "line",
        x: -300,
        y: 0,
        points: [
          [0, 0],
          [500, -400],
          [-90, 300],
        ],
      },
    ],
  },
  "a drawing off the saved view": {
    zoom: 8.4,
    elements: [box(4000, 900), box(4200, 990)],
  },
  "a hidden shape far away": {
    zoom: 12.5,
    elements: [
      box(0, 0),
      box(9000, 0, { customData: { atlas: { hidden: true } } }),
    ],
  },
  "a data layer": {
    zoom: 12.55,
    points: [
      [-600, -300],
      [650, 280],
    ],
  },
  "a picture": {
    zoom: 13.2,
    picture: [
      [-400, -200],
      [500, 420],
    ],
  },
  "layers that are off": {
    zoom: 12.2,
    elements: [box(0, 0)],
    points: [[5000, 0]],
    picture: [
      [900, 900],
      [2000, 2000],
    ],
    layersVisible: false,
  },
  "a region": { zoom: 5.45, elements: [pin(-300, -390), pin(280, 390)] },
  "no content": { zoom: 10.8 },
};

describe("the early tile", () => {
  const screens = { PHONE, LAPTOP, FRAME };
  const pages = [
    ["m", ""],
    ["m", "?view=fit"],
    ["embed", ""],
    ["embed", "?view=saved"],
  ] as const;

  for (const [name, drawn] of Object.entries(MAPS)) {
    it(`is in the middle of the first view: ${name}`, async () => {
      const hash = await shareHash(drawn);
      for (const [size, screen] of Object.entries(screens)) {
        for (const [page, search] of pages) {
          fetchMock.mockClear();
          localStorage.clear();
          const where = `${size} /${page}${search} `;
          expect(where + (await earlyTile(page, hash, screen, search))).toBe(
            where + (await shownTile(page, hash, screen, drawn.zoom, search)),
          );
        }
      }
    });
  }
});
