import {
  FRAME_STYLE,
  sceneCoordsToViewportCoords,
  THEME,
} from "@atlasdraw/common";

import type { ExcalidrawFrameLikeElement } from "@atlasdraw/element/types";

import type { AppState } from "../types";
import type { CSSProperties } from "react";

/**
 * Where a frame's name goes and how it looks. The name is an element over the
 * canvas, not ink on it, so the editor and the read-only scene each make one.
 */
export const frameNameStyle = (
  frame: ExcalidrawFrameLikeElement,
  appState: Pick<
    AppState,
    | "height"
    | "offsetLeft"
    | "offsetTop"
    | "scrollX"
    | "scrollY"
    | "theme"
    | "zoom"
  >,
): CSSProperties => {
  const { x, y } = sceneCoordsToViewportCoords(
    { sceneX: frame.x, sceneY: frame.y },
    appState,
  );
  return {
    position: "absolute",
    // Positioning from bottom so that we don't to either
    // calculate text height or adjust using transform (which)
    // messes up input position when editing the frame name.
    // This makes the positioning deterministic and we can calculate
    // the same position when rendering to canvas / svg.
    bottom: `${
      appState.height + FRAME_STYLE.nameOffsetY - y + appState.offsetTop
    }px`,
    left: `${x - appState.offsetLeft}px`,
    zIndex: 2,
    fontSize: FRAME_STYLE.nameFontSize,
    color:
      appState.theme === THEME.DARK
        ? FRAME_STYLE.nameColorDarkTheme
        : FRAME_STYLE.nameColorLightTheme,
    lineHeight: FRAME_STYLE.nameLineHeight,
    width: "max-content",
    maxWidth: `${frame.width * appState.zoom.value}px`,
    overflow: "hidden",
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
  };
};
