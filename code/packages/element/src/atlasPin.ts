// Atlasdraw: a pin of the map.
//
// The app stores a pin as an ellipse with `customData.tool = "pin"`
// (apps/atlas-app/src/tools/seedToElement.ts). A pin is a point, not a drawn
// circle: its element is PIN_SIZE wide, so a selection box, a snap or an arrow
// that asks for its place gets the place, and what the user sees is a dot of
// one size on the screen at every zoom (`drawPin`). A press, the selection
// border and the edge of the screen go by that dot (`pinReach`).
//
// Its words are its details, not a text inside the ellipse, so a pin is no
// text container (typeChecks.ts#isTextBindableContainer).

import type { ExcalidrawElement, FileId } from "./types";

export const isPin = (element: {
  readonly type: string;
  readonly customData?: unknown;
}): boolean =>
  element.type === "ellipse" &&
  (element.customData as { tool?: unknown } | null | undefined)?.tool === "pin";

/** The longest file id, as the app's recordChecks.ts caps it. */
const PHOTO_ID_MAX = 256;

/**
 * The id of a pin's photo, a file of the drawing: `customData.pin.photo`.
 * Null when the pin has none, or when the field is no file id.
 */
export const pinPhotoId = (customData: unknown): FileId | null => {
  const photo = (
    customData as { pin?: { photo?: unknown } | null } | null | undefined
  )?.pin?.photo;
  return typeof photo === "string" &&
    photo.trim() !== "" &&
    photo.length <= PHOTO_ID_MAX
    ? (photo as FileId)
    : null;
};

/** The width of a pin's element, in scene units: never seen beside the dot. */
export const PIN_SIZE = 1;

/** The radius of the dot with its white edge, in screen pixels. */
export const PIN_REACH_PX = 8;
const PIN_RADIUS_PX = 6;

/** How far a pin's dot goes past its place, in scene units. */
export const pinReach = (zoom: { value: number }): number =>
  PIN_REACH_PX / zoom.value;

/** Draw the dot. The context is in scene units. */
export const drawPin = (
  pin: ExcalidrawElement,
  context: CanvasRenderingContext2D,
  view: { zoom: { value: number }; scrollX: number; scrollY: number },
): void => {
  const px = 1 / view.zoom.value;
  context.beginPath();
  context.arc(
    pin.x + pin.width / 2 + view.scrollX,
    pin.y + pin.height / 2 + view.scrollY,
    PIN_RADIUS_PX * px,
    0,
    2 * Math.PI,
  );
  // White outside the dot's own edge, so a pale pin shows on a pale map.
  context.lineWidth = 2 * (PIN_REACH_PX - PIN_RADIUS_PX) * px;
  context.strokeStyle = "#ffffff";
  context.stroke();
  context.fillStyle =
    pin.backgroundColor === "transparent"
      ? pin.strokeColor
      : pin.backgroundColor;
  context.fill();
  context.lineWidth = 2 * px;
  context.strokeStyle = pin.strokeColor;
  context.stroke();
};
