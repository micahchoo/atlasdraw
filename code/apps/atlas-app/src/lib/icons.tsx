// SPDX-License-Identifier: AGPL-3.0-only
//
// The app's one icon source. A component never draws its own icon <svg>
// (lib/__tests__/icons.test.tsx refuses one).
//
// Convention, for every icon here:
// - a 24×24 viewBox (tabler-icons, as Excalidraw's toolbar uses);
// - stroke and fill are `currentColor` or `none`, so the icon takes the
//   colour of the button around it;
// - the size comes from CSS through `className`, never from attributes;
// - `aria-hidden`: the button or the text beside the icon gives the name.
//
// Where the app shows a concept next to Excalidraw's own chrome (the tool
// strip, the sidebar that holds the Layers panel, a close button), the icon
// IS Excalidraw's, re-exported below, so the two match exactly. The icons
// drawn here are the ones Excalidraw does not have.

import React, { cloneElement } from "react";

import {
  CloseIcon as ExcalidrawCloseIcon,
  DotsHorizontalIcon,
  PinIcon as ExcalidrawPinIcon,
  chevronRight,
  collapseDownIcon,
  collapseUpIcon,
  eyeClosedIcon,
  eyeIcon,
  searchIcon,
} from "@atlasdraw/excalidraw/components/sharedIcons";

import type { SVGProps } from "react";

export interface IconProps {
  className?: string;
}

/** An icon drawn here: tabler, 24×24, round caps and joins. */
interface DrawnIconProps extends IconProps {
  /** In viewBox units; 1.5 unless the icon sets its own. */
  strokeWidth?: number;
}

const drawn =
  (children: React.ReactNode, strokeWidth = 1.5) =>
  ({ className, strokeWidth: width = strokeWidth }: DrawnIconProps) =>
    (
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={width}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
      >
        {children}
      </svg>
    );

/** One of Excalidraw's icons, as a component that takes a className. */
const excalidraw =
  (icon: React.ReactElement<SVGProps<SVGSVGElement>>) =>
  ({ className }: IconProps) =>
    cloneElement(icon, { className });

// ---------------------------------------------------------------------------
// Excalidraw's icons
// ---------------------------------------------------------------------------

/** The Pin tool, in Excalidraw's tool strip. */
export const PinIcon = excalidraw(ExcalidrawPinIcon);
/** The place search, beside Excalidraw's tool strip. */
export const SearchIcon = excalidraw(searchIcon);
/** Close a popup or a panel, as Excalidraw's dialogs do. */
export const CloseIcon = excalidraw(ExcalidrawCloseIcon);
/** A layer is shown / hidden (the Layers panel, in Excalidraw's sidebar). */
export const EyeIcon = excalidraw(eyeIcon);
export const EyeClosedIcon = excalidraw(eyeClosedIcon);
/** A row's actions menu. */
export const DotsIcon = excalidraw(DotsHorizontalIcon);
/** Move up / move down; a disclosure that is open / closed. */
export const ChevronUpIcon = excalidraw(collapseUpIcon);
export const ChevronDownIcon = excalidraw(collapseDownIcon);
export const ChevronRightIcon = excalidraw(chevronRight);

// ---------------------------------------------------------------------------
// Icons drawn here
// ---------------------------------------------------------------------------

/** tabler-icons: stack-2 — layered sheets (the sidebar's Layers tab). */
export const LayersIcon = drawn(
  <>
    <path d="M12 4l-8 4l8 4l8 -4l-8 -4" />
    <path d="M4 12l8 4l8 -4" />
    <path d="M4 16l8 4l8 -4" />
  </>,
);

/** tabler-icons: ruler-2 — the Measure tool. */
export const MeasureIcon = drawn(
  <>
    <path d="M17 3l4 4l-14 14l-4 -4z" />
    <path d="M16 7l-1.5 -1.5" />
    <path d="M13 10l-1.5 -1.5" />
    <path d="M10 13l-1.5 -1.5" />
    <path d="M7 16l-1.5 -1.5" />
  </>,
);

/** tabler-icons: current-location — where the user is. */
export const WhereIAmIcon = drawn(
  <>
    <path d="M9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" />
    <path d="M4 12a8 8 0 1 0 16 0a8 8 0 1 0 -16 0" />
    <path d="M12 2l0 2" />
    <path d="M12 20l0 2" />
    <path d="M20 12l2 0" />
    <path d="M2 12l2 0" />
  </>,
);

/** tabler-icons: arrows-maximize — all of a shared map. */
export const WholeMapIcon = drawn(
  <>
    <path d="M16 4l4 0l0 4" />
    <path d="M14 10l6 -6" />
    <path d="M8 20l-4 0l0 -4" />
    <path d="M4 20l6 -6" />
    <path d="M16 20l4 0l0 -4" />
    <path d="M14 14l6 6" />
    <path d="M8 4l-4 0l0 4" />
    <path d="M4 4l6 6" />
  </>,
);

/** tabler-icons: filter — a layer shows only the rows its filter lets through. */
export const FilterIcon = drawn(
  <path d="M4 4h16v2.172a2 2 0 0 1 -.586 1.414l-4.414 4.414v7l-6 2v-8.5l-4.48 -4.928a2 2 0 0 1 -.52 -1.345z" />,
);

/** tabler-icons: photo — a picture file. */
export const PictureIcon = drawn(
  <>
    <path d="M15 8h.01" />
    <path d="M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3z" />
    <path d="M3 16l5 -5c.928 -.893 2.072 -.893 3 0l5 5" />
    <path d="M14 14l1 -1c.928 -.893 2.072 -.893 3 0l3 3" />
  </>,
);

/** tabler-icons: file-text — a page to print. */
export const PageIcon = drawn(
  <>
    <path d="M14 3v4a1 1 0 0 0 1 1h4" />
    <path d="M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2z" />
    <path d="M9 9h1" />
    <path d="M9 13h6" />
    <path d="M9 17h6" />
  </>,
);

/** tabler-icons: polygon — shapes for a map program. */
export const ShapesIcon = drawn(
  <>
    <path d="M10 5a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" />
    <path d="M17 8a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" />
    <path d="M3 11a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" />
    <path d="M13 19a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" />
    <path d="M6.5 9.5l3.5 -3" />
    <path d="M14 5.5l3 1.5" />
    <path d="M18.5 10l-2.5 7" />
    <path d="M13.5 17.5l-7 -5" />
  </>,
);

/** tabler-icons: map — the whole map in one file. */
export const MapIcon = drawn(
  <>
    <path d="M3 7l6 -3l6 3l6 -3v13l-6 3l-6 -3l-6 3v-13" />
    <path d="M9 4v13" />
    <path d="M15 7v13" />
  </>,
);

/** tabler-icons: grip-vertical — a layer row's drag handle. */
export const GripIcon = drawn(
  <>
    <path d="M9 5m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />
    <path d="M9 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />
    <path d="M9 19m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />
    <path d="M15 5m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />
    <path d="M15 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />
    <path d="M15 19m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />
  </>,
);
