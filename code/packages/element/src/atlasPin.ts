// Atlasdraw: a pin of the map.
//
// The app stores a pin as an ellipse with `customData.tool = "pin"`
// (apps/atlas-app/src/tools/seedToElement.ts). Its words are its details, not
// a text inside the ellipse: a bound text stretched the pin to hold itself.
// So a pin is no text container (typeChecks.ts#isTextBindableContainer).

export const isPin = (element: {
  readonly type: string;
  readonly customData?: unknown;
}): boolean =>
  element.type === "ellipse" &&
  (element.customData as { tool?: unknown } | null | undefined)?.tool === "pin";
