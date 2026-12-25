// SPDX-License-Identifier: MPL-2.0
// Can this browser give MapLibre true pixels from a canvas?
//
// Without a glyphs URL, MapLibre draws each letter on a canvas and reads the
// pixels back. A browser that resists fingerprinting can answer with noise
// (Firefox with privacy.resistFingerprinting), with no error, and then every
// name on the map is a grey block.

const SIZE = 16;

/** The same kind of canvas MapLibre draws its letters on. */
function canvas(): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(SIZE, SIZE);
  }
  const element = document.createElement("canvas");
  element.width = element.height = SIZE;
  return element;
}

/**
 * Fill the left half of a small canvas, read it back, and compare. Some
 * browsers move each value by a little, which letters survive, so a pixel
 * need only be on the correct side. False when there is no canvas at all.
 */
export function canDrawLetters(): boolean {
  try {
    const context = canvas().getContext("2d", {
      willReadFrequently: true,
    }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
    context.fillStyle = "black";
    context.fillRect(0, 0, SIZE / 2, SIZE);
    const { data } = context.getImageData(0, 0, SIZE, SIZE);
    for (let pixel = 0; pixel < SIZE * SIZE; pixel++) {
      const alpha = data[pixel * 4 + 3];
      const filled = pixel % SIZE < SIZE / 2;
      if (filled ? alpha < 192 : alpha > 63) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}
