// SPDX-License-Identifier: AGPL-3.0-only
//
// Shrink a photo the user picks for a pin. The pin's popup shows it at most
// 240 by 180 CSS px, and the photo travels in the file, the autosave and the
// share link, so the camera's megabytes only cost.
//
// The fork's shrinkPicture does the work, as it does for a picture on the
// drawing. It leaves out the EXIF, with the place the photo was taken.

import { shrinkPicture } from "@atlasdraw/excalidraw";

/** The longest side of a stored photo: the popup on a phone at 3x, and room. */
const LONGEST_SIDE_PX = 1024;
const QUALITY = 0.8;

/** An extended WebP ("VP8X") has its flags in byte 20; 0x02 is animation. */
async function isAnimatedWebp(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 21).arrayBuffer());
  return (
    String.fromCharCode(...head.subarray(12, 16)) === "VP8X" &&
    (head[20] & 0x02) !== 0
  );
}

/**
 * The photo as the map stores it. Rejects when the browser cannot read it.
 *
 * - JPEG: always written again, so its metadata never enters the map.
 * - PNG and WebP: the picked file stays when the copy is not smaller; its
 *   metadata then stays too.
 * - A GIF, an animated WebP and any other type stay as picked: a canvas
 *   keeps one frame only.
 */
export async function shrinkPhoto(file: File): Promise<Blob> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    return file;
  }
  if (file.type === "image/webp" && (await isAnimatedWebp(file))) {
    return file;
  }
  const small = await shrinkPicture(file, LONGEST_SIDE_PX, QUALITY);
  return file.type === "image/jpeg" || small.size < file.size ? small : file;
}
