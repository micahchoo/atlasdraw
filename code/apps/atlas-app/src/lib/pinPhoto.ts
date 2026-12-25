// SPDX-License-Identifier: AGPL-3.0-only
//
// Shrink a photo the user picks for a pin. The pin's popup shows it at most
// 240 by 180 CSS px, and the photo travels in the file, the autosave and the
// share link, so the camera's megabytes only cost.
//
// The browser's own decoder and encoder do the work, not the fork's
// resizeImageFile: that one loads its resizer on demand, which can fail
// offline or in a tab older than a deploy. A canvas writes pixels only, so the
// EXIF, with the place the photo was taken, is gone, and the decoder has
// turned them upright.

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
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  try {
    const { width, height } = bitmap;
    const scale = Math.min(1, LONGEST_SIDE_PX / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  // Its type may differ: a browser that cannot write WebP writes PNG.
  const small = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, file.type, QUALITY),
  );
  if (!small) {
    throw new Error("The browser did not write the photo.");
  }
  return file.type === "image/jpeg" || small.size < file.size ? small : file;
}
