// SPDX-License-Identifier: AGPL-3.0-only
//
// The view that a shared map opens on, worked out from the text of its link
// before the viewer's code is here (warmBasemap.ts asks for its tile).
//
// The viewer itself counts what the map holds (contentBox in embed.ts,
// pinPlaces.ts) and lets MapLibre fit it (showAllOf and fitWithTitles in
// fitMapToContent.ts). That code would add 1.7 KB to the page of every
// visitor, so this is a short second copy of its rules. The margins and the
// width of the titles are the same code. firstView.test.ts runs both and
// compares the tiles: change them together.
//
// Left out, to stay short: the room for the words of a small note at the edge.

import { worldAt } from "@atlasdraw/basemap/src/early-tile";

import { FIT_MAX_ZOOM, FIT_PADDING, sidePadding } from "./fitRoom";
import { titleReach } from "./titleReach";

/** Of a place, each axis goes from 0 to 1 across the world (worldAt). */
type Pair = [x: number, y: number];

/** An element of a `v3:` link (packElement in @atlasdraw/data link.ts). */
interface PackedElement {
  x: number;
  y: number;
  width?: number;
  height?: number;
  /** Each point of a line is a step from the one before. */
  points?: number[];
  containerId?: string | null;
  customData?: { atlas?: { hidden?: boolean }; pin?: { title?: string } };
}

type Positions = number[] | Positions[];

/** The text of a `v3:` link, as far as the first view needs it. */
export interface PackedMap {
  /** Only a map that began as an old file has one: another middle. */
  world?: unknown;
  elements?: PackedElement[];
  layers?: {
    visible: boolean;
    data?: { features: { geometry: { coordinates: Positions } | null }[] };
    corners?: Positions;
  }[];
}

export interface View {
  middle: Pair;
  zoom: number;
}

/** The scene of a link is the world at zoom 22, from its middle. */
const inWorld = (at: number) => at / 2 ** 31 + 0.5;

/**
 * The first view on a map of `size` pixels. `isFit`: it always fits, as
 * view=fit in embed.ts. A turned shape counts as not turned. Throws when it
 * cannot read the map.
 */
export function firstView(
  { world, elements = [], layers = [] }: PackedMap,
  saved: View,
  isFit: boolean,
  size: Pair,
): View {
  if (world) {
    throw world;
  }
  let { middle, zoom } = saved;
  const places: Pair[] = [];
  /** Where each titled pin is, and how far its title goes from there, in px. */
  const titles: [x: number, reach: number][] = [];

  for (const el of elements) {
    const { customData } = el;
    // The words of a shape are in the shape.
    if (el.containerId || customData?.atlas?.hidden) {
      continue;
    }
    const { width = 0, height = 0, points = [0, 0, width, height] } = el;
    let { x, y } = el;
    const title = customData?.pin?.title;
    if (title) {
      titles.push([inWorld(x + width / 2), titleReach(title)]);
    }
    for (let i = 0; i < points.length; i += 2) {
      places.push([inWorld((x += points[i])), inWorld((y += points[i + 1]))]);
    }
  }
  const add = (at: Positions): void => {
    if (typeof at[0] === "number") {
      places.push(worldAt(at[0], at[1] as number));
    } else {
      (at as Positions[]).forEach(add);
    }
  };
  for (const { visible, data, corners } of layers) {
    if (visible) {
      add(
        corners ??
          // A group of shapes has no coordinates: add() throws.
          data?.features.map((f) =>
            f.geometry ? f.geometry.coordinates : [],
          ) ??
          [],
      );
    }
  }
  if (!places.length) {
    return saved;
  }

  /** The middle of what the map holds, and from there to its edge. */
  const box = [0, 1].map((axis) => {
    const all = places.map((at) => at[axis]);
    const least = Math.min(...all);
    const most = Math.max(...all);
    return [(least + most) / 2, (most - least) / 2];
  });
  /** Half of `px` screen pixels. The world is 512 of them at zoom 0. */
  const half = (px: number) => px / 1024 / 2 ** zoom;
  /** How far the titles go past the right edge of the screen, in pixels. */
  const lack = () =>
    Math.max(
      0,
      ...titles.map(
        ([x, reach]) => (x - middle[0]) / half(2) + reach - size[0] / 2,
      ),
    );
  /** The screen shows all of the box (1), or a part (-1). */
  const shows = (edge: number) =>
    box.every(
      ([at, reach], i) =>
        Math.abs(at - middle[i]) + edge * reach <= half(size[i]),
    );
  if (isFit || !shows(1) || lack()) {
    const closest = Math.min(
      FIT_MAX_ZOOM,
      isFit || !shows(-1) ? FIT_MAX_ZOOM : zoom,
    );
    const side = sidePadding();
    let room = 0;
    // As fitWithTitles: a fit, and 8 more tries at the most.
    for (let tries = 0; tries < 9; tries++) {
      const free = [size[0] - 2 * side - room, size[1] - side - FIT_PADDING];
      zoom = Math.min(
        closest,
        ...box.map(([, reach], i) => Math.log2(free[i] / reach / 1024)),
      );
      middle = [box[0][0] + half(room), box[1][0] + half(FIT_PADDING - side)];
      const more = lack();
      if (!more) {
        break;
      }
      room = Math.min(room + more, size[0] / 2);
    }
  }
  return { middle, zoom };
}
