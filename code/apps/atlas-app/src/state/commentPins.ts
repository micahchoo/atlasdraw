// SPDX-License-Identifier: AGPL-3.0-only
//
// The comments of an older file, as pins. Atlasdraw had comment threads
// until 2026-12 (docs/architecture/adr/0021-the-link-is-the-map.md); a pin
// with a note does the same job. Each comment becomes one pin where the
// comment was: the author is its title and the words its description.
//
// A comment on a shape or an image goes to the middle of it. When that shape
// is gone, the pin goes to the middle of the saved view, so no words are
// lost. Comments at one place stand side by side, or the top pin would hide
// the others.

import {
  sceneUnitsPerPixel,
  shapeCenter,
  toLngLat,
  toScene,
  type SceneShape,
} from "@atlasdraw/geo";

import type { Manifest, SavedComment, SceneElement } from "@atlasdraw/data";

import { seedToElement } from "../tools/seedToElement";

import { PIN_LIMITS, withPinDetails } from "./pinDetails";

/** From one pin's centre to the next, in screen pixels. */
const SPACING_PX = 20;

interface Place {
  x: number;
  y: number;
}

/** Where a comment is, in scene coordinates; null when its target is gone. */
function placeOf(
  anchor: SavedComment["anchor"],
  scene: readonly SceneElement[],
  manifest: Manifest,
): Place | null {
  const { lng, lat } = anchor;
  if (Number.isFinite(lng) && Number.isFinite(lat)) {
    return toScene(manifest.world, lng as number, lat as number);
  }
  const shape = scene.find((el) => el.id === anchor.elementId);
  if (shape) {
    return shapeCenter(shape as unknown as SceneShape);
  }
  const raster = manifest.layers.find((l) => l.id === anchor.rasterId);
  if (raster?.kind === "raster") {
    const points = raster.corners.map(([x, y]) =>
      toScene(manifest.world, x, y),
    );
    return {
      x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
      y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
    };
  }
  return null;
}

/** One pin for each comment. */
export function commentPins(
  comments: readonly SavedComment[],
  scene: readonly SceneElement[],
  manifest: Manifest,
): SceneElement[] {
  const { world, camera } = manifest;
  const step = SPACING_PX * sceneUnitsPerPixel(world, camera.zoom);
  const taken = new Map<string, number>();
  return comments.map((comment) => {
    const at =
      placeOf(comment.anchor, scene, manifest) ??
      toScene(world, camera.center[0], camera.center[1]);
    const key = `${at.x},${at.y}`;
    const nth = taken.get(key) ?? 0;
    taken.set(key, nth + 1);
    const { lng, lat } = toLngLat(world, {
      x: at.x + nth * step,
      y: at.y,
    });
    const pin = seedToElement(
      {
        type: "custom",
        customType: "pin",
        geo: { kind: "point", lng, lat, zRef: camera.zoom },
      },
      world,
    );
    const title = `${comment.authorName.trim() || "Comment"}${
      comment.resolved ? " (resolved)" : ""
    }`;
    return {
      ...pin,
      // The same file opened twice gives the same pins.
      id: `comment-${comment.id}`,
      customData: withPinDetails(pin.customData, {
        title: title.slice(-PIN_LIMITS.title),
        description: comment.text,
      }),
    } as unknown as SceneElement;
  });
}
